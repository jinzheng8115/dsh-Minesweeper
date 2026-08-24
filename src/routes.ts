/**
 * 人类玩家面板的 HTTP API。
 * 注册一个 prefix 路由 /minesweeper-agent/api，按子路径分发：
 *   GET  /state                 → 结构化快照（防作弊字形棋盘）
 *   POST /new                   → 开新局 {difficulty?, rows?, cols?, mines?, seed?}
 *   POST /reveal                → 挖开 {row, col}
 *   POST /flag                  → 插旗/拔旗 {row, col, action?}
 *   POST /chord                 → 快翻 {row, col}
 * 变更类请求要求同源（与 dsh1024 的 requireTrustedPost 同一策略）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'

import type { FlagAction } from './session.ts'
import type { MinesweeperService } from './service.ts'
import { visibleGlyph } from './render.ts'

const ROUTE_PREFIX = '/minesweeper-agent/api'
const BODY_LIMIT_BYTES = 4 * 1024
const FLAG_ACTIONS: FlagAction[] = ['toggle', 'place', 'remove']

interface WebServerLike {
  register(route: { kind: 'exact' | 'prefix'; path: string; handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }): () => void
}

function isSameOrigin(req: IncomingMessage): boolean {
  const host = req.headers.host
  if (!host) return false
  const origin = req.headers.origin
  if (origin) {
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }
  const referer = req.headers.referer
  if (referer) {
    try {
      return new URL(referer).host === host
    } catch {
      return false
    }
  }
  // 无 Origin/Referer 的 POST（非浏览器客户端）按不可信处理，面板自身始终携带。
  return false
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > BODY_LIMIT_BYTES) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 把内部快照序列化为面板友好的 JSON（字形棋盘已过防作弊滤网） */
export function serializeState(svc: MinesweeperService) {
  const snap = svc.snapshot()
  if (!snap) return null
  const grid: string[][] = []
  for (let row = 0; row < snap.rows; row += 1) {
    const line: string[] = []
    for (let col = 0; col < snap.cols; col += 1) line.push(visibleGlyph(snap, row, col))
    grid.push(line)
  }
  return {
    roundId: snap.roundId,
    status: snap.status,
    difficulty: snap.difficulty,
    custom: snap.custom,
    rows: snap.rows,
    cols: snap.cols,
    mineCount: snap.mineCount,
    flagsUsed: snap.flagsUsed,
    revealedCells: snap.revealedCells,
    totalSafeCells: snap.totalCells - snap.mineCount,
    elapsedSeconds: snap.elapsedSeconds,
    seed: snap.seed ?? null,
    lastMove: svc.getLastMove(),
    grid,
  }
}

/** dsh-host-webserver 的 webServer 服务最小结构约束（本包不安装其类型） */
interface WebServerHost {
  webServer: WebServerLike
  effect(disposer: () => void, name?: string): void
}

export function mountGameRoutes(ctx: Context, svc: MinesweeperService, onGameOver: () => void): void {
  ;(ctx as unknown as { inject(services: string[], cb: (host: WebServerHost) => void): void }).inject(
    ['webServer'],
    (host) => {
      host.effect(
        () =>
          host.webServer.register({
            kind: 'prefix',
            path: ROUTE_PREFIX,
            handler: (req, res) => {
              void handle(req, res, svc, onGameOver)
            },
          }),
        'dsh-minesweeper: http routes',
      )
    },
  )
}

async function handle(req: IncomingMessage, res: ServerResponse, svc: MinesweeperService, onGameOver: () => void): Promise<void> {
  let subPath = '/'
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    subPath = url.pathname.slice(ROUTE_PREFIX.length) || '/'
  } catch {
    sendJson(res, 400, { error: 'bad request url' })
    return
  }

  try {
    if (req.method === 'GET' && (subPath === '/' || subPath === '/state')) {
      sendJson(res, 200, { ok: true, state: serializeState(svc), note: svc.snapshot() ? undefined : '当前没有对局。' })
      return
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' })
      return
    }
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: 'untrusted origin' })
      return
    }

    const bodyText = await readBody(req)
    let body: Record<string, unknown> = {}
    if (bodyText.trim()) {
      body = JSON.parse(bodyText) as Record<string, unknown>
    }

    const respond = (note?: string) => {
      onGameOver()
      sendJson(res, 200, { ok: true, state: serializeState(svc), note })
    }

    switch (subPath) {
      case '/new': {
        const options: Record<string, unknown> = {}
        for (const key of ['difficulty', 'rows', 'cols', 'mines', 'seed'] as const) {
          if (body[key] !== undefined && body[key] !== null && body[key] !== '') options[key] = body[key]
        }
        for (const key of ['rows', 'cols', 'mines', 'seed'] as const) {
          if (options[key] !== undefined) options[key] = Number(options[key])
        }
        const result = svc.newGame(options, 'human')
        if (result.error) {
          onGameOver()
          sendJson(res, 200, { ok: false, error: result.error, state: serializeState(svc) })
          return
        }
        respond()
        return
      }
      case '/reveal': {
        const result = svc.reveal(Number(body.row), Number(body.col), 'human')
        respond(result.note)
        return
      }
      case '/flag': {
        const action = (body.action ?? 'toggle') as FlagAction
        if (!FLAG_ACTIONS.includes(action)) {
          sendJson(res, 200, { ok: false, error: `无效的 action：“${action}”` })
          return
        }
        const result = svc.flag(Number(body.row), Number(body.col), action, 'human')
        respond(result.note)
        return
      }
      case '/chord': {
        const result = svc.chord(Number(body.row), Number(body.col), 'human')
        respond(result.note)
        return
      }
      default:
        sendJson(res, 404, { error: `unknown action: ${subPath}` })
    }
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}
