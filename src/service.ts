/**
 * MinesweeperService —— 人机共享的游戏状态源。
 * 工具调用（agent）与 HTTP 路由（人类面板）都操作同一个会话实例，
 * 终局事件通过 drainGameOver() 恰好广播一次，无论哪一方触发终局。
 */
import { getNeighbors } from './game/config.ts'
import { MineSession, type FlagAction, type GameOverRecord, type GameSnapshot, type SessionOptions } from './session.ts'

export interface ActionResult {
  changed: boolean
  note?: string
}

/** 本步由谁走的（工具调用=agent，HTTP 面板=human） */
export type MoveActor = 'human' | 'agent'

export interface LastMove {
  actor: MoveActor
  action: 'new' | 'reveal' | 'flag' | 'chord'
  detail?: string
}

export class MinesweeperService {
  private session: MineSession | null = null
  private announcedRound: string | null = null
  private lastMove: LastMove | null = null

  constructor(public defaultDifficulty: SessionOptions['difficulty'] = 'beginner') {}

  get current(): MineSession | null {
    return this.session
  }

  /** 最近一次行动（含操作者），供面板显示对战节奏 */
  getLastMove(): LastMove | null {
    return this.lastMove
  }

  /** 当前快照；无对局时返回 null */
  snapshot(): GameSnapshot | null {
    return this.session ? this.session.snapshot() : null
  }

  /**
   * 若当前对局已终局且尚未广播过，返回其记录（并标记已广播）。
   * 调用方负责把它变成 minesweeper/game-over 事件。
   */
  drainGameOver(): GameOverRecord | null {
    const s = this.session
    if (!s || !s.isTerminal || s.id === this.announcedRound) return null
    this.announcedRound = s.id
    return s.gameOverRecord()
  }

  newGame(options: SessionOptions = {}, actor: MoveActor = 'agent'): { error?: string } {
    const resolved: SessionOptions = { difficulty: this.defaultDifficulty, ...options }
    try {
      this.session = new MineSession(resolved)
      const snap = this.session.snapshot()
      this.lastMove = { actor, action: 'new', detail: `${snap.rows}×${snap.cols}/${snap.mineCount}雷` }
      return {}
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  reveal(row: number, col: number, actor: MoveActor = 'agent'): ActionResult {
    const s = this.requireSession()
    if (typeof s === 'string') return { changed: false, note: s }
    try {
      const outcome = s.reveal(row, col)
      if (!outcome.changed) return { changed: false, note: '该格无法挖开（已翻开、已插旗、坐标越界或对局已结束）。' }
      this.lastMove = { actor, action: 'reveal', detail: `(${row}, ${col})` }
      return { changed: true }
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) }
    }
  }

  flag(row: number, col: number, action: FlagAction = 'toggle', actor: MoveActor = 'agent'): ActionResult {
    const s = this.requireSession()
    if (typeof s === 'string') return { changed: false, note: s }
    try {
      const outcome = s.flag(row, col, action)
      if (!outcome.changed) return { changed: false, note: '标记未变化（越界、已翻开或旗数已达上限）。' }
      this.lastMove = { actor, action: 'flag', detail: `(${row}, ${col})${action !== 'toggle' ? ' ' + action : ''}` }
      return { changed: true }
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) }
    }
  }

  chord(row: number, col: number, actor: MoveActor = 'agent'): ActionResult {
    const s = this.requireSession()
    if (typeof s === 'string') return { changed: false, note: s }
    try {
      const outcome = s.chord(row, col)
      if (!outcome.changed) return { changed: false, note: '快翻未生效（目标不是已翻开的数字格，或周围旗数与数字不符）。' }
      this.lastMove = { actor, action: 'chord', detail: `(${row}, ${col})` }
      return { changed: true }
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * 确定性自动求解：反复应用两条 100% 可靠的经典规则直到无进展 ——
   *   A. 旗数 == 数字 → 快翻剩余隐藏邻格（必然安全）
   *   B. 隐藏格数 + 旗数 == 数字 → 给全部隐藏邻格插旗（必然是雷）
   * 只做可证明的推理，从不猜测；把机械步骤从 LLM 挪到服务端，大幅减少往返。
   * 注意：若人类插了错旗，规则会被带偏（与经典扫雷一致）。
   */
  autoStep(actor: MoveActor = 'agent', maxRounds = 500): { rounds: number; revealed: number; flagged: number; chords: number } {
    const s = this.requireSession()
    if (typeof s === 'string') return { rounds: 0, revealed: 0, flagged: 0, chords: 0 }
    let revealed = 0
    let flagged = 0
    let chords = 0
    let rounds = 0
    for (; rounds < maxRounds; rounds += 1) {
      if (s.isTerminal) break
      const snap = s.snapshot()
      let progressed = false
      scan: for (let r = 0; r < snap.rows; r += 1) {
        for (let c = 0; c < snap.cols; c += 1) {
          const cell = snap.board[r][c]
          if (!cell.isRevealed || cell.isMine || cell.adjacentMines === 0) continue
          const neighbors = getNeighbors(cell, snap.rows, snap.cols)
          const hidden = neighbors.filter(({ row, col }) => !snap.board[row][col].isRevealed && !snap.board[row][col].isFlagged)
          const flags = neighbors.filter(({ row, col }) => snap.board[row][col].isFlagged).length
          if (hidden.length === 0) continue
          if (flags === cell.adjacentMines) {
            const out = s.chord(r, c)
            if (out.changed) {
              chords += 1
              revealed += out.revealedCount
              progressed = true
              break scan   // 棋盘已变，重新扫描
            }
          } else if (flags + hidden.length === cell.adjacentMines) {
            for (const { row, col } of hidden) {
              const out = s.flag(row, col, 'place')
              if (out.changed) flagged += 1
            }
            progressed = true
            break scan
          }
        }
      }
      if (!progressed) break
    }
    return { rounds, revealed, flagged, chords }
  }

  /** 有对局返回实例；无对局返回提示文案（调用方 typeof 收窄） */
  private requireSession(): MineSession | string {
    return this.session ?? '当前没有对局。请先开局（面板点「新局」，或让模型调 minesweeper_new）。'
  }
}
