/**
 * dsh-minesweeper —— DeepSeek Harness 扫雷插件。
 *
 * 双入口共享同一张棋盘（MinesweeperService 是唯一状态源）：
 *   ① Agent：minesweeper_* 工具集，经 ctx.tools 流水线操作
 *   ② 人类：Web 面板（client/client.js）经 /minesweeper-agent/api 路由操作
 * 终局时广播 'minesweeper/game-over' 事件，无论由哪一方触发。
 *
 * 架构分层：
 *   src/game/*     纯游戏内核（移植自 Retro Minesweeper，零框架依赖）
 *   src/session.ts     单局会话（无 React 版 useMinesweeper）
 *   src/render.ts      模型可见渲染（防作弊）
 *   src/service.ts     共享状态服务（人机同棋盘的核心）
 *   src/routes.ts      人类面板 HTTP API
 *   src/index.ts       Cordis 接线（工具 + 路由 + 事件 + 配置）
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

import type { Difficulty } from './game/types.ts'
import { DIFFICULTIES } from './game/config.ts'
import type { FlagAction } from './session.ts'
import { MinesweeperService } from './service.ts'
import { mountGameRoutes } from './routes.ts'
import { renderView, summarizeRecord } from './render.ts'

// 事件类型声明合并：让 ctx.emit / ctx.on 对本事件具备完整类型
declare module '@deepseek-ai/cordis' {
  interface Events {
    'minesweeper/game-over'(record: import('./session.ts').GameOverRecord): void
  }
}

export interface Config {
  defaultDifficulty: Difficulty
}

const configSchema = Schema.object({
  defaultDifficulty: Schema.union(['beginner', 'intermediate', 'expert']).default('beginner'),
})

/** 模块级导出：供 harness loader 读取 */
export const Config: Schema<Config> = configSchema as Schema<Config>

export const name = 'dsh-minesweeper'
export const inject = ['tools']

const VALID_DIFFICULTIES = Object.keys(DIFFICULTIES) as Difficulty[]
const FLAG_ACTIONS: FlagAction[] = ['toggle', 'place', 'remove']

const TEXT_OUTPUT = {
  schema: { type: 'string' },
  render: (_args: unknown, value: string) => [{ type: 'text', text: value }],
} satisfies {
  schema: { type: 'string' }
  render(args: unknown, value: string): Array<{ type: 'text'; text: string }>
}

export function apply(ctx: Context, config?: Config) {
  // schema 默认值 + 运行时兜底：loader 挂载会传入验证后的 config，
  // 直接 ctx.plugin(fn) 挂载时 config 为空，回退到内置默认。
  const initialDifficulty = (config?.defaultDifficulty ?? 'beginner') as Difficulty
  if (!VALID_DIFFICULTIES.includes(initialDifficulty)) {
    throw new Error(`invalid minesweeper config: unknown difficulty "${initialDifficulty}"`)
  }

  // 人机共享的唯一状态源
  const svc = new MinesweeperService(initialDifficulty)

  /** 每次变更后检查终局并广播事件（同一局只广播一次） */
  function announceGameOver(): void {
    const record = svc.drainGameOver()
    if (record) {
      ctx.emit('minesweeper/game-over', record)
      console.log(`[dsh-minesweeper] game over: ${summarizeRecord(record)}`)
    }
  }

  // 人类玩家面板的 HTTP API（webServer 就绪后挂载）
  mountGameRoutes(ctx, svc, announceGameOver)

  ctx.tools.register(defineTool({
    name: 'minesweeper_new',
    description: '开始一局新的扫雷。可指定难度或自定义棋盘尺寸，可选随机种子以复现对局。注意：面板上的玩家与你共用这张棋盘。',
    parameters: {
      difficulty: {
        type: 'string',
        enum: VALID_DIFFICULTIES,
        description: `难度（beginner=9x9/10雷, intermediate=16x16/40雷, expert=16x30/99雷）；与自定义尺寸二选一，都缺省时使用插件配置的默认难度`,
      },
      rows: { type: 'number', description: '自定义行数(5~24)，需与 cols、mines 同时提供，优先于 difficulty' },
      cols: { type: 'number', description: '自定义列数(5~40)' },
      mines: { type: 'number', description: '自定义雷数(1 ~ rows*cols-9)' },
      seed: { type: 'number', description: '可选随机种子；相同种子+相同操作序列可复现同一局' },
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const result = svc.newGame({
        difficulty: args.difficulty,
        rows: args.rows,
        cols: args.cols,
        mines: args.mines,
        seed: args.seed,
      })
      if (result.error) return `开局失败：${result.error}`
      const snap = svc.snapshot()!
      return [
        `新对局已就绪（${snap.rows}x${snap.cols}，雷 ${snap.mineCount}）。首次挖开任意格子即布雷开局（首击及其周围一圈保证安全）。当前盘面：`,
        renderView(snap),
        snap.seed !== undefined ? `（seed=${snap.seed}）` : '',
      ].filter(Boolean).join('\n\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_state',
    description: '查看当前扫雷盘面（不含未翻开格子的地雷信息）。人类玩家可能正在同一棋盘上行动，重要决策前先看一眼最新状态。',
    parameters: {},
    output: TEXT_OUTPUT,
    async execute() {
      const snap = svc.snapshot()
      if (!snap) {
        return [
          '当前没有对局。请先调用 minesweeper_new 开局。',
          '提示：minesweeper_reveal 的 row/col 参考盘面上的行列坐标；首次挖开必安全。',
        ].join('\n')
      }
      return renderView(snap)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_reveal',
    description: '挖开指定格子的扫雷操作。踩雷即输；翻开全部安全格即胜。',
    parameters: {
      row: { type: 'number', required: true, description: '行号（从 0 开始）' },
      col: { type: 'number', required: true, description: '列号（从 0 开始）' },
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return '当前没有对局。请先调用 minesweeper_new 开局。'
      const result = svc.reveal(args.row, args.col, 'agent')
      announceGameOver()
      const view = renderView(svc.snapshot()!)
      return result.changed ? view : [result.note ?? '操作未生效。', view].join('\n\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_flag',
    description: '在指定格子插旗/拔旗。旗数不能超过总雷数；已翻开的格子不能插旗。',
    parameters: {
      row: { type: 'number', required: true, description: '行号（从 0 开始）' },
      col: { type: 'number', required: true, description: '列号（从 0 开始）' },
      action: { type: 'string', enum: FLAG_ACTIONS, description: '插旗方式，默认 toggle' },
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return '当前没有对局。请先调用 minesweeper_new 开局。'
      const action: FlagAction = args.action ?? 'toggle'
      const result = svc.flag(args.row, args.col, action, 'agent')
      announceGameOver()
      const view = renderView(svc.snapshot()!)
      return result.changed ? view : [result.note ?? '标记未变化。', view].join('\n\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_chord',
    description: '快翻（chord）：在已翻开的数字格上，若其周围旗数恰好等于该数字，则同时挖开其余相邻格。数字与旗不符时不生效。',
    parameters: {
      row: { type: 'number', required: true, description: '行号（从 0 开始）' },
      col: { type: 'number', required: true, description: '列号（从 0 开始）' },
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return '当前没有对局。请先调用 minesweeper_new 开局。'
      const result = svc.chord(args.row, args.col, 'agent')
      announceGameOver()
      const view = renderView(svc.snapshot()!)
      return result.changed ? view : [result.note ?? '快翻未生效。', view].join('\n\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_auto',
    description: '自动执行所有 100% 确定的机械步骤并迭代到无进展：旗数满足的数字格快翻、剩余隐藏格恰为雷数的自动插旗。只做可证明的推理、绝不猜测（除非盘面上有人类插的错旗）。每次推理后先调它清理机械步骤，再专注真正需要动脑的部分。',
    parameters: {},
    output: TEXT_OUTPUT,
    async execute() {
      if (!svc.snapshot()) return '当前没有对局。请先调用 minesweeper_new 开局。'
      const stats = svc.autoStep('agent')
      announceGameOver()
      const snap = svc.snapshot()!
      const summary = `auto 完成：${stats.rounds} 轮迭代，快翻 ${stats.chords} 次（挖开 ${stats.revealed} 格），插旗 ${stats.flagged} 面。`
      if (snap.status === 'won') return [summary, renderView(snap)].join('\n\n')
      if (snap.status === 'lost') return [summary, '（盘面上存在错误旗子导致 auto 误判踩雷）', renderView(snap)].join('\n\n')
      return [summary, '剩余为需要推理或猜测的部分：', renderView(snap)].join('\n\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'minesweeper_moves',
    description: '批量按顺序执行多步操作（reveal/flag/chord），遇终局提前停止。把你确定的多个推理一次性提交，避免逐格往返。',
    parameters: {
      moves: {
        type: 'array',
        required: true,
        description: '按执行顺序排列的操作列表，最多 40 步',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            action: { type: 'string', enum: ['reveal', 'flag', 'chord'], description: '操作类型' },
            row: { type: 'integer', required: true, description: '行号' },
            col: { type: 'integer', required: true, description: '列号' },
            flagAction: { type: 'string', enum: ['toggle', 'place', 'remove'], description: 'action=flag 时可选，默认 place' },
          },
        },
      },
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return '当前没有对局。请先调用 minesweeper_new 开局。'
      const moves = args.moves.slice(0, 40)
      const log: string[] = []
      for (const [i, mv] of moves.entries()) {
        if (svc.snapshot()!.status === 'won' || svc.snapshot()!.status === 'lost') {
          log.push(`${i + 1}. 对局已结束，剩余 ${moves.length - i} 步未执行`)
          break
        }
        let result
        if (mv.action === 'reveal') result = svc.reveal(mv.row, mv.col, 'agent')
        else if (mv.action === 'chord') result = svc.chord(mv.row, mv.col, 'agent')
        else result = svc.flag(mv.row, mv.col, mv.flagAction ?? 'place', 'agent')
        const tag = mv.action === 'flag' ? `${mv.action}(${mv.flagAction ?? 'place'})` : mv.action
        log.push(`${i + 1}. ${tag} (${mv.row},${mv.col}) → ${result.changed ? 'ok' : '跳过：' + (result.note ?? '无效果')}`)
        if (result.changed && svc.snapshot()!.status === 'lost') break
      }
      announceGameOver()
      const snap = svc.snapshot()!
      return [log.join('\n'), renderView(snap)].join('\n\n')
    },
  }))

  // 系统提示词策略段：教模型用批量/auto 模式玩，减少往返（order 100–199 为工具指引约定区）
  try {
    ctx.systemPrompt.section({
      name: 'minesweeper-strategy',
      order: 105,
      text: [
        '扫雷插件（minesweeper_* 工具）高效玩法：',
        '- 每次盘面变化后先调 minesweeper_auto：它会在服务端迭代执行全部确定性步骤（快翻+自动插旗），绝不猜测。',
        '- auto 后若未终局，把你能确定的多步推理合并成一次 minesweeper_moves 批量提交；不要逐格调 reveal。',
        '- 只在剩余局面需要真正推理或猜测时逐步思考；除非用户要求详细推理，每步说明控制在一句话以内。',
        '- 对手是人类玩家（同一棋盘）：行动前先 minesweeper_state 获取最新局面，避免基于过期视图推理。',
      ].join('\n'),
    })
  } catch {
    // systemPrompt 服务不可用时（如极简测试环境）静默跳过，不影响工具本身
  }

  console.log(`[dsh-minesweeper] ready — 7 tools + human panel routes registered, default difficulty: ${initialDifficulty}`)
}

// 把依赖与配置 schema 直接附着到 apply 上：不经 loader、直接 ctx.plugin(apply)
// 挂载时（如测试或其它插件组合）cordis 同样能解析依赖并校验配置。
Object.assign(apply, {
  inject: ['tools'],
  Config: configSchema,
})
