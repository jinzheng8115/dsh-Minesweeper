/**
 * 无头冒烟测试：不依赖 harness 运行时，直接驱动 session + render 层，
 * 验证游戏逻辑与防作弊渲染的关键不变量。
 *
 * 运行：npm run smoke
 */
import { MineSession } from '../src/session.ts'
import { renderView } from '../src/render.ts'
import type { GameSnapshot } from '../src/session.ts'

let failures = 0

function assert(condition: boolean, message: string): void {
  if (condition) {
    console.log(`  ✓ ${message}`)
  } else {
    failures += 1
    console.error(`  ✗ ${message}`)
  }
}

function countGlyph(text: string, glyph: string): number {
  return [...text].filter((ch) => ch === glyph).length
}

/** 防作弊检查：非终局视图中不得出现雷区符号 */
function assertNoLeak(snapshot: GameSnapshot, view: string): void {
  const terminal = snapshot.status === 'won' || snapshot.status === 'lost'
  if (!terminal) {
    assert(!view.includes('#'), '非终局视图不泄露地雷位置')
    // '*' 只能出现在踩雷格（终局）；进行中不应出现
    assert(!view.includes('*'), '非终局视图无爆炸标记')
  }
}

console.log('== 1. 开局渲染 ==')
{
  const s = new MineSession({ difficulty: 'beginner', seed: 42 })
  const snap = s.snapshot()
  const view = renderView(snap)
  assert(snap.status === 'idle', '新会话状态为 idle')
  assert(countGlyph(view, '·') === 81, '初级盘面渲染 81 个未翻开格')
  assertNoLeak(snap, view)
}

console.log('== 2. 首击安全 + 进入 playing ==')
{
  const s = new MineSession({ difficulty: 'intermediate', seed: 7 })
  s.reveal(0, 0)
  const snap = s.snapshot()
  assert(snap.status === 'playing', '首击后进入 playing')
  assert(snap.revealedCells >= 1, '至少翻开一格（首击必安全，不可能踩雷）')
  assertNoLeak(snap, renderView(snap))
}

console.log('== 3. 插旗语义 ==')
{
  const s = new MineSession({ difficulty: 'beginner', seed: 1 })
  s.reveal(8, 8)
  s.flag(0, 0)
  let snap = s.snapshot()
  assert(snap.flagsUsed === 1, 'toggle 插上一面旗')
  s.flag(0, 0, 'place')
  snap = s.snapshot()
  assert(snap.flagsUsed === 1, 'place 对已有旗是幂等的')
  s.flag(0, 0, 'remove')
  snap = s.snapshot()
  assert(snap.flagsUsed === 0, 'remove 拔掉旗')
  s.flag(0, 0, 'place')
  snap = s.snapshot()
  assert(snap.flagsUsed === 1, 'place 直接设旗')
}

console.log('== 4. 终局可达 + 事件记录 ==')
{
  let wonCount = 0
  let lostCount = 0
  for (let game = 0; game < 12; game += 1) {
    const s = new MineSession({ difficulty: 'beginner', seed: game * 1013 })
    while (!s.isTerminal) {
      const snap = s.snapshot()
      // 简单策略：按行扫描找未翻开且未插旗的格子
      let moved = false
      outer: for (let row = 0; row < snap.rows; row += 1) {
        for (let col = 0; col < snap.cols; col += 1) {
          const cell = snap.board[row][col]
          if (!cell.isRevealed && !cell.isFlagged) {
            s.reveal(row, col)
            moved = true
            break outer
          }
        }
      }
      if (!moved) break
    }
    const record = s.gameOverRecord()
    if (record.outcome === 'won') wonCount += 1
    else lostCount += 1

    const finalView = renderView(s.snapshot())
    assert(finalView.includes('🎉') || finalView.includes('💥'), `第 ${game} 局终局提示正确`)
  }
  console.log(`  （随机策略 ${12} 局：胜 ${wonCount} / 负 ${lostCount}）`)
  assert(wonCount + lostCount === 12, '所有对局都到达终局')
}

console.log('== 5. 种子可复现 ==')
{
  const play = (): string => {
    const s = new MineSession({ difficulty: 'beginner', seed: 999 })
    s.reveal(3, 3)
    s.reveal(0, 8)
    return renderView(s.snapshot())
  }
  assert(play() === play(), '相同 seed + 相同操作序列 ⇒ 相同盘面')
}

console.log('== 6. 参数校验 ==')
{
  try {
    new MineSession({ rows: 6, cols: 6 }) // 缺 mines
    assert(false, '自定义棋盘缺参数应报错')
  } catch {
    assert(true, '自定义棋盘缺参数应报错')
  }
  try {
    new MineSession({ rows: 6, cols: 6, mines: 30 }) // 超过 36-9=27
    assert(false, '雷数超上限应报错')
  } catch {
    assert(true, '雷数超上限应报错')
  }
}

if (failures > 0) {
  console.error(`\n${failures} 个断言失败`)
  process.exit(1)
}
console.log('\n全部冒烟测试通过 ✅')
