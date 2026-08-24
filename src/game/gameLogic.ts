import { getNeighbors } from './config.ts'
import type { Board, RevealResult } from './types.ts'

function cloneBoard(board: Board): Board {
  return board.map((row) => row.map((cell) => ({ ...cell })))
}

function isValid(board: Board, row: number, col: number): boolean {
  return row >= 0 && row < board.length && col >= 0 && col < (board[0]?.length ?? 0)
}

export function countFlags(board: Board): number {
  return board.flat().filter((cell) => cell.isFlagged).length
}

export function revealCell(board: Board, row: number, col: number): RevealResult {
  if (!isValid(board, row, col)) return { board, hitMine: false, revealedCount: 0 }
  const target = board[row][col]
  if (target.isFlagged || target.isRevealed) return { board, hitMine: false, revealedCount: 0 }

  const nextBoard = cloneBoard(board)
  if (target.isMine) {
    nextBoard[row][col].isRevealed = true
    nextBoard[row][col].exploded = true
    return { board: nextBoard, hitMine: true, revealedCount: 1 }
  }

  const queue: Array<{ row: number; col: number }> = [{ row, col }]
  const visited = new Set<string>()
  let revealedCount = 0

  while (queue.length > 0) {
    const position = queue.shift()!
    const key = `${position.row}:${position.col}`
    if (visited.has(key) || !isValid(nextBoard, position.row, position.col)) continue
    visited.add(key)
    const cell = nextBoard[position.row][position.col]
    if (cell.isFlagged || cell.isRevealed || cell.isMine) continue

    cell.isRevealed = true
    revealedCount += 1
    if (cell.adjacentMines === 0) {
      queue.push(...getNeighbors(cell, nextBoard.length, nextBoard[0].length))
    }
  }

  return { board: nextBoard, hitMine: false, revealedCount }
}

export function chordCell(board: Board, row: number, col: number): RevealResult {
  if (!isValid(board, row, col)) return { board, hitMine: false, revealedCount: 0 }
  const target = board[row][col]
  if (!target.isRevealed || target.isMine || target.adjacentMines === 0) {
    return { board, hitMine: false, revealedCount: 0 }
  }

  const neighbors = getNeighbors(target, board.length, board[0]?.length ?? 0)
  const flaggedCount = neighbors.filter(({ row: neighborRow, col: neighborCol }) => board[neighborRow][neighborCol].isFlagged).length
  if (flaggedCount !== target.adjacentMines) return { board, hitMine: false, revealedCount: 0 }

  let nextBoard = board
  let revealedCount = 0
  for (const neighbor of neighbors) {
    const cell = nextBoard[neighbor.row][neighbor.col]
    if (cell.isFlagged || cell.isRevealed) continue
    const result = revealCell(nextBoard, neighbor.row, neighbor.col)
    nextBoard = result.board
    revealedCount += result.revealedCount
    if (result.hitMine) return { board: nextBoard, hitMine: true, revealedCount }
  }

  return { board: nextBoard, hitMine: false, revealedCount }
}

export function toggleFlag(board: Board, row: number, col: number, mineCount: number): Board {
  if (!isValid(board, row, col)) return board
  const cell = board[row][col]
  if (cell.isRevealed) return board
  if (!cell.isFlagged && countFlags(board) >= mineCount) return board
  const nextBoard = cloneBoard(board)
  nextBoard[row][col].isFlagged = !nextBoard[row][col].isFlagged
  return nextBoard
}

export function revealAllMines(board: Board): Board {
  return board.map((row) => row.map((cell) => (cell.isMine ? { ...cell, isRevealed: true } : { ...cell })))
}

export function hasWon(board: Board): boolean {
  return board.flat().every((cell) => cell.isMine || cell.isRevealed)
}
