/**
 * 模型可见视图渲染 —— 防作弊是硬性要求：
 * 引擎棋盘的每个 Cell 都携带 isMine，直接序列化给模型等于看答案玩。
 * 本模块只暴露「玩家视角」信息：
 *   · 未翻开   F 插旗   0-8 已翻开的数字   * 踩雷   # 终局后揭示的地雷
 */
import type { GameSnapshot } from './session.ts'
import { DIFFICULTY_LABELS } from './game/config.ts'

const HIDDEN = '·'
const FLAG = 'F'
const EXPLODED = '*'
const MINE_REVEALED = '#'

function pad2(value: number): string {
  return String(value).padStart(2, ' ')
}

function cellGlyph(snapshot: GameSnapshot, row: number, col: number): string {
  const cell = snapshot.board[row][col]
  if (cell.exploded) return EXPLODED
  if (cell.isFlagged && !cell.isRevealed) return FLAG
  if (cell.isRevealed) {
    if (cell.isMine) return MINE_REVEALED // 仅终局后可能出现
    return String(cell.adjacentMines)
  }
  // 未翻开：只有终局后才允许显示地雷位置（此时对局已结束，不构成作弊）
  if (isTerminal(snapshot.status) && cell.isMine) return MINE_REVEALED
  return HIDDEN
}

function isTerminal(status: GameSnapshot['status']): boolean {
  return status === 'won' || status === 'lost'
}

/** 单格的模型/面板可见字形 —— 防作弊规则的唯一实现点 */
export function visibleGlyph(snapshot: GameSnapshot, row: number, col: number): string {
  return cellGlyph(snapshot, row, col)
}

export function renderBoard(snapshot: GameSnapshot): string {
  const lines: string[] = []

  // 列坐标头（两位数字，与格子一一对应）
  lines.push('   ' + Array.from({ length: snapshot.cols }, (_, col) => pad2(col)).join(' '))
  for (let row = 0; row < snapshot.rows; row += 1) {
    const cells = Array.from({ length: snapshot.cols }, (_, col) => ` ${cellGlyph(snapshot, row, col)} `).join('')
    lines.push(`${pad2(row)} ${cells}`)
  }
  return lines.join('\n')
}

export function renderFooter(snapshot: GameSnapshot): string {
  const statusText: Record<GameSnapshot['status'], string> = {
    idle: '未开局（首次挖开将布雷并开始计时；首击必安全）',
    playing: '进行中',
    won: '胜利',
    lost: '失败',
  }
  const parts = [
    `${snapshot.custom ? '自定义' : DIFFICULTY_LABELS[snapshot.difficulty]}`,
    `${snapshot.rows}x${snapshot.cols}`,
    `雷 ${snapshot.mineCount}`,
    `旗 ${snapshot.flagsUsed}`,
    `已翻开 ${snapshot.revealedCells}/${snapshot.totalCells - snapshot.mineCount}`,
    `用时 ${snapshot.elapsedSeconds}s`,
    `状态 ${statusText[snapshot.status]}`,
  ]
  if (snapshot.seed !== undefined) parts.push(`seed=${snapshot.seed}`)
  return parts.join(' | ')
}

export function renderView(snapshot: GameSnapshot): string {
  const sections = [renderBoard(snapshot), renderFooter(snapshot)]

  if (snapshot.status === 'won') {
    sections.push(`🎉 全部安全格已翻开！用时 ${snapshot.elapsedSeconds} 秒。可用 minesweeper_new 开下一局。`)
  } else if (snapshot.status === 'lost') {
    sections.push('💥 踩雷，本局结束（# 为全部地雷位置）。可总结经验后用 minesweeper_new 重开。')
  }

  return sections.join('\n\n')
}

/** 终局事件 payload 的单行摘要 */
export function summarizeRecord(record: { difficulty: string; outcome: string; elapsedSeconds: number; mineCount: number }): string {
  const result = record.outcome === 'won' ? '胜利' : '失败'
  return `扫雷对局结束：${record.difficulty} | ${result} | 用时 ${record.elapsedSeconds}s | 雷 ${record.mineCount}`
}
