import type { Difficulty, DifficultyConfig, Position } from './types.ts'

export const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert: { rows: 16, cols: 30, mines: 99 },
}

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  beginner: '初级',
  intermediate: '中级',
  expert: '高级',
}

export function getNeighbors(position: Position, rows: number, cols: number): Position[] {
  const neighbors: Position[] = []
  for (let row = position.row - 1; row <= position.row + 1; row += 1) {
    for (let col = position.col - 1; col <= position.col + 1; col += 1) {
      if ((row !== position.row || col !== position.col) && row >= 0 && row < rows && col >= 0 && col < cols) {
        neighbors.push({ row, col })
      }
    }
  }
  return neighbors
}

export function getSafePositions(position: Position, rows: number, cols: number): Position[] {
  return [position, ...getNeighbors(position, rows, cols)]
}
