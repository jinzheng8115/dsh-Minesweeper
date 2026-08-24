import { DIFFICULTIES, getNeighbors, getSafePositions } from './config.ts'
import type { Board, Cell, Difficulty, DifficultyConfig, Position } from './types.ts'

export function createBoard(configOrDifficulty: DifficultyConfig | Difficulty): Board {
  const config = typeof configOrDifficulty === 'string' ? DIFFICULTIES[configOrDifficulty] : configOrDifficulty
  return Array.from({ length: config.rows }, (_, row) =>
    Array.from({ length: config.cols }, (_, col): Cell => ({
      row,
      col,
      isMine: false,
      adjacentMines: 0,
      isRevealed: false,
      isFlagged: false,
      exploded: false,
    })),
  )
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.max(0, Math.min(0.999999, rng())) * (index + 1))
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}

export function calculateAdjacentMines(board: Board): Board {
  const rows = board.length
  const cols = board[0]?.length ?? 0
  return board.map((row) => row.map((cell) => ({
    ...cell,
    adjacentMines: getNeighbors(cell, rows, cols).filter(({ row: neighborRow, col: neighborCol }) => board[neighborRow][neighborCol].isMine).length,
  })))
}

export function placeMines(board: Board, first: Position, rng: () => number = Math.random, requestedMineCount?: number): Board {
  const rows = board.length
  const cols = board[0]?.length ?? 0
  const configuredMineCount = Math.min(
    board.flat().length - 1,
    Math.max(0, requestedMineCount ?? inferMineCount(board)),
  )
  const safeKeys = new Set(getSafePositions(first, rows, cols).map(({ row, col }) => `${row}:${col}`))
  const candidates = board.flat().filter((cell) => !safeKeys.has(`${cell.row}:${cell.col}`))
  const selected = shuffle(candidates, rng).slice(0, configuredMineCount)
  const mineKeys = new Set(selected.map(({ row, col }) => `${row}:${col}`))
  return calculateAdjacentMines(board.map((row) => row.map((cell) => ({
    ...cell,
    isMine: mineKeys.has(`${cell.row}:${cell.col}`),
  }))))
}

function inferMineCount(board: Board): number {
  const total = board.flat().length
  if (total === 81) return 10
  if (total === 256) return 40
  if (total === 480) return 99
  return Math.max(1, Math.floor(total * 0.12))
}

/**
 * mulberry32 —— 可复现的种子随机数生成器。
 * 相同 seed + 相同操作序列 ⇒ 同一局棋盘，便于调试与评测。
 */
export function seededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
