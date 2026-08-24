/**
 * MineSession —— 单局扫雷会话。
 * 逻辑移植自原项目 src/hooks/useMinesweeper.ts，去除 React 依赖：
 * - 状态编排（idle → playing → won | lost）与 hook 完全一致
 * - 首次成功挖开时布雷（首击位置及周围 8 格安全）
 * - 计时改为惰性计算（Date.now 差值），不持有定时器，无需 effect 清理
 */
import { DIFFICULTIES } from './game/config.ts'
import { createBoard, placeMines, seededRng } from './game/board.ts'
import { chordCell, countFlags, hasWon, revealAllMines, revealCell, toggleFlag } from './game/gameLogic.ts'
import type { Board, Difficulty, DifficultyConfig, GameOutcome, GameStatus } from './game/types.ts'

export interface SessionOptions {
  difficulty?: Difficulty
  /** 自定义尺寸（三者同时提供时生效，优先于 difficulty） */
  rows?: number
  cols?: number
  mines?: number
  /** 可选随机种子；相同种子 + 相同操作序列可复现同一局 */
  seed?: number
}

export type FlagAction = 'toggle' | 'place' | 'remove'

export interface StepOutcome {
  changed: boolean
  hitMine: boolean
  revealedCount: number
}

/** 服务端完整快照（含雷区信息，仅供插件内部 / 渲染层使用，不可直接给模型） */
export interface GameSnapshot {
  roundId: string
  difficulty: Difficulty
  custom: boolean
  status: GameStatus
  board: Board
  mineCount: number
  rows: number
  cols: number
  flagsUsed: number
  revealedCells: number
  totalCells: number
  elapsedSeconds: number
  seed?: number
}

/** 终局记录（作为 minesweeper/game-over 事件的 payload） */
export interface GameOverRecord {
  roundId: string
  difficulty: Difficulty
  outcome: GameOutcome
  elapsedSeconds: number
  mineCount: number
  flagsUsed: number
  revealedCells: number
}

const MIN_SIDE = 5
const MAX_ROWS = 24
const MAX_COLS = 40

function createRoundId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export class MineSession {
  readonly id = createRoundId()
  readonly difficulty: Difficulty
  readonly custom: boolean
  readonly config: DifficultyConfig
  readonly seed?: number

  private board: Board
  private rng: () => number
  private status: GameStatus = 'idle'
  private startedAtMs = 0
  private endedAtMs = 0

  constructor(options: SessionOptions = {}) {
    const { rows, cols, mines } = options
    if (rows !== undefined || cols !== undefined || mines !== undefined) {
      if (rows === undefined || cols === undefined || mines === undefined) {
        throw new Error('自定义棋盘需要同时提供 rows、cols、mines')
      }
      if (!Number.isInteger(rows) || !Number.isInteger(cols) || !Number.isInteger(mines)) {
        throw new Error('rows/cols/mines 必须是整数')
      }
      if (rows < MIN_SIDE || rows > MAX_ROWS) throw new Error(`rows 必须在 ${MIN_SIDE}~${MAX_ROWS} 之间`)
      if (cols < MIN_SIDE || cols > MAX_COLS) throw new Error(`cols 必须在 ${MIN_SIDE}~${MAX_COLS} 之间`)
      // 保证首击安全区（首击 + 8 邻格）之外至少还有一颗雷的位置
      if (mines < 1 || mines > rows * cols - 9) {
        throw new Error(`mines 必须在 1~${rows * cols - 9} 之间（需为首击保留安全区）`)
      }
      this.difficulty = 'beginner'
      this.custom = true
      this.config = { rows, cols, mines }
    } else {
      this.difficulty = options.difficulty ?? 'beginner'
      if (!(this.difficulty in DIFFICULTIES)) throw new Error(`未知难度: ${this.difficulty}`)
      this.custom = false
      this.config = DIFFICULTIES[this.difficulty]
    }

    this.seed = options.seed
    this.rng = options.seed === undefined ? Math.random : seededRng(options.seed)
    this.board = createBoard(this.config)
  }

  get currentStatus(): GameStatus {
    return this.status
  }

  get isTerminal(): boolean {
    return this.status === 'won' || this.status === 'lost'
  }

  reveal(row: number, col: number): StepOutcome {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error('row/col 必须是整数')
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 }

    // 与原 hook 一致：首击布雷并进入 playing
    const sourceBoard = this.status === 'idle'
      ? placeMines(this.board, { row, col }, this.rng, this.config.mines)
      : this.board
    if (this.status === 'idle') {
      this.startedAtMs = Date.now()
      this.status = 'playing'
    }

    const result = revealCell(sourceBoard, row, col)
    if (!result.hitMine && result.revealedCount === 0) {
      // 无效点击（已翻开/已插旗/越界）：状态回退到 idle 前的语义由 status 决定，
      // 但首击已消耗 —— 与原 hook 行为一致（首次有效挖开才算开局），
      // 这里保持 playing，因为雷已布下且计时开始更符合直觉。
      if (!this.hasAnyRevealed()) {
        this.status = 'idle'
        this.startedAtMs = 0
      }
      return { changed: false, hitMine: false, revealedCount: 0 }
    }

    this.board = result.hitMine ? revealAllMines(result.board) : result.board
    if (result.hitMine) {
      this.finish('lost')
    } else if (hasWon(this.board)) {
      this.finish('won')
    }
    return { changed: true, hitMine: result.hitMine, revealedCount: result.revealedCount }
  }

  flag(row: number, col: number, action: FlagAction = 'toggle'): StepOutcome {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error('row/col 必须是整数')
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 }

    const before = countFlags(this.board)
    let nextBoard = toggleFlag(this.board, row, col, this.config.mines)
    if (nextBoard !== this.board) {
      // toggle 已生效，按 action 校正：
      // place 但结果是无旗（原本已有旗被翻掉）→ 还原；remove 同理反向。
      const cell = nextBoard[row][col]
      if (action === 'place' && !cell.isFlagged) nextBoard = this.board
      if (action === 'remove' && cell.isFlagged) nextBoard = this.board
    }
    const after = countFlags(nextBoard)
    this.board = nextBoard
    return { changed: after !== before, hitMine: false, revealedCount: 0 }
  }

  chord(row: number, col: number): StepOutcome {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error('row/col 必须是整数')
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 }

    const result = chordCell(this.board, row, col)
    if (!result.hitMine && result.revealedCount === 0) {
      return { changed: false, hitMine: false, revealedCount: 0 }
    }

    this.board = result.hitMine ? revealAllMines(result.board) : result.board
    if (result.hitMine) {
      this.finish('lost')
    } else if (hasWon(this.board)) {
      this.finish('won')
    }
    return { changed: true, hitMine: result.hitMine, revealedCount: result.revealedCount }
  }

  snapshot(): GameSnapshot {
    const flat = this.board.flat()
    return {
      roundId: this.id,
      difficulty: this.difficulty,
      custom: this.custom,
      status: this.status,
      board: this.board,
      mineCount: this.config.mines,
      rows: this.config.rows,
      cols: this.config.cols,
      flagsUsed: flat.filter((cell) => cell.isFlagged).length,
      revealedCells: flat.filter((cell) => cell.isRevealed && !cell.isMine).length,
      totalCells: flat.length,
      elapsedSeconds: this.elapsedSeconds(),
      seed: this.seed,
    }
  }

  gameOverRecord(): GameOverRecord {
    const snap = this.snapshot()
    return {
      roundId: snap.roundId,
      difficulty: snap.difficulty,
      outcome: snap.status === 'won' ? 'won' : 'lost',
      elapsedSeconds: snap.elapsedSeconds,
      mineCount: snap.mineCount,
      flagsUsed: snap.flagsUsed,
      revealedCells: snap.revealedCells,
    }
  }

  private finish(outcome: GameOutcome): void {
    this.status = outcome
    this.endedAtMs = Date.now()
    void outcome
  }

  private hasAnyRevealed(): boolean {
    return this.board.flat().some((cell) => cell.isRevealed)
  }

  private elapsedSeconds(): number {
    if (this.startedAtMs === 0) return 0
    const end = this.endedAtMs !== 0 ? this.endedAtMs : Date.now()
    return Math.floor((end - this.startedAtMs) / 1000)
  }
}
