/**
 * 扫雷核心类型定义。
 * 移植自 Retro Minesweeper（/Volumes/Code/Coding/Minesweeper/src/game/types.ts），
 * 保持纯 TS、零运行时依赖。
 */

export type Difficulty = 'beginner' | 'intermediate' | 'expert'
export type GameStatus = 'idle' | 'playing' | 'won' | 'lost'
export type GameOutcome = 'won' | 'lost'

export interface Position {
  row: number
  col: number
}

export interface DifficultyConfig {
  rows: number
  cols: number
  mines: number
}

export interface Cell extends Position {
  isMine: boolean
  adjacentMines: number
  isRevealed: boolean
  isFlagged: boolean
  exploded: boolean
}

export type Board = Cell[][]

export interface RevealResult {
  board: Board
  hitMine: boolean
  revealedCount: number
}
