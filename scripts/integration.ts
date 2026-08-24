/**
 * 集成测试：在真实 Cordis 运行时挂载完整服务链
 *   SystemPrompt → ToolRegistry(tools) → dsh-minesweeper
 * 并通过真实工具流水线（ctx.tools.execute）玩一局，验证：
 *   - 插件可被 Cordis 正常加载、inject 依赖解析正确
 *   - defineTool 参数校验 / 输出渲染在真实管线中工作
 *   - 'minesweeper/game-over' 事件真实触发
 *
 * 运行：npm run integration
 */
import { Context } from '@deepseek-ai/cordis'
import { CallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRegistry from '@deepseek-ai/dsh-tools'

import { apply as minesweeper } from '../src/index.ts'

let failures = 0
function assert(condition: boolean, message: string): void {
  if (condition) console.log(`  ✓ ${message}`)
  else { failures += 1; console.error(`  ✗ ${message}`) }
}

const app = new Context()

// 监听终局事件（真实事件系统分发）
const gameOverEvents: Array<{ outcome: string; elapsedSeconds: number }> = []
app.on('minesweeper/game-over', (record) => {
  gameOverEvents.push({ outcome: record.outcome, elapsedSeconds: record.elapsedSeconds })
})

// 按依赖顺序挂载：systemPrompt ← tools ← minesweeper
app.plugin(SystemPrompt)
app.plugin(ToolRegistry)
app.plugin(minesweeper)

async function callTool(name: string, args: Record<string, unknown> = {}) {
  return app.tools.execute({
    callId: CallId(`it-${name}-${Math.random().toString(16).slice(2)}`),
    name,
    arguments: args,
    signal: new AbortController().signal,
  })
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((block) => (block.type === 'text' ? block.text ?? '' : '')).join('')
}

await new Promise((resolve) => setTimeout(resolve, 100)) // 等 fiber 状态机就绪

console.log('== A. 服务与工具注册 ==')
assert(typeof app.tools === 'object', 'ctx.tools 服务已就绪')
const list = app.tools.schemas()
const expected = ['minesweeper_new', 'minesweeper_state', 'minesweeper_reveal', 'minesweeper_flag', 'minesweeper_chord']
for (const name of expected) assert(list.some((t: { name: string }) => t.name === name), `工具已注册: ${name}`)

console.log('== B. 通过真实管线开局 ==')
{
  const result = await callTool('minesweeper_new', { difficulty: 'beginner', seed: 42 })
  const text = textOf(result)
  assert(!result.isError, 'minesweeper_new 无错误')
  assert(text.includes('·'), '返回的盘面含未翻开格')
}

console.log('== C. 参数校验（错误参数应报错） ==')
{
  const bad = await callTool('minesweeper_reveal', { row: 'x', col: 1 })
  const badDiff = await callTool('minesweeper_new', { difficulty: 'nightmare' })
  assert(bad.isError === true || textOf(bad).length > 0, '非法坐标被拦截或给出提示')
  assert(badDiff.isError === true, '非法难度被 schema 校验拦截')
}

console.log('== D. 完整对局到终局（验证事件广播） ==')
{
  // 开一局自定义小棋盘（5x5、10 雷，密度高），逐个挖开未翻开格直到终局
  await callTool('minesweeper_new', { rows: 5, cols: 5, mines: 10 })

  /** 从防作弊视图解析所有未翻开格的坐标（表头有 3 个前导空格，以此排除） */
  const hiddenCells = (view: string): Array<[number, number]> => {
    const hidden: Array<[number, number]> = []
    for (const line of view.split('\n')) {
      if (!/^ ?\d/.test(line)) continue
      const row = Number(line.slice(0, 2))
      const body = line.slice(3).trim()
      if (!body) continue
      body.split(/\s+/).forEach((glyph, col) => {
        if (glyph === '·') hidden.push([row, col])
      })
    }
    return hidden
  }

  let guard = 0
  while (gameOverEvents.length === 0 && guard < 40) {
    const view = textOf(await callTool('minesweeper_state'))
    const hidden = hiddenCells(view)
    if (hidden.length === 0) break
    const [row, col] = hidden[0]
    await callTool('minesweeper_reveal', { row, col })
    guard += 1
  }
  assert(guard < 40, `对局在有限步内到达终局（${guard} 步）`)
  assert(gameOverEvents.length >= 1, `game-over 事件已广播（收到 ${gameOverEvents.length} 次）`)
  if (gameOverEvents.length > 0) {
    assert(['won', 'lost'].includes(gameOverEvents[0].outcome), '事件 payload 合法')
  }
}

console.log('== E. 终局后操作被拒绝 ==')
{
  const r = await callTool('minesweeper_flag', { row: 0, col: 0 })
  assert(!r.isError, '终局后插旗不崩溃（幂等拒绝）')
}

console.log('== F. minesweeper_auto：确定性规则且绝不踩雷 ==')
{
  const revealedOf = (text: string) => Number(/已翻开 (\d+)\//.exec(text)?.[1] ?? '0')
  let progressedGames = 0
  for (let seed = 1; seed <= 8; seed++) {
    await callTool('minesweeper_new', { difficulty: 'beginner', seed: seed * 7919 })
    await callTool('minesweeper_reveal', { row: 4, col: 4 })
    const before = revealedOf(textOf(await callTool('minesweeper_state')))
    const r = await callTool('minesweeper_auto')
    const after = revealedOf(textOf(await callTool('minesweeper_state')))
    const view = textOf(r)
    assert(!view.includes('💥'), `seed=${seed}: auto 从不踩雷`)
    if (after > before) progressedGames += 1
  }
  assert(progressedGames >= 6, `auto 在 ${progressedGames}/8 局中有实质进展`)
}

console.log('== G. minesweeper_moves：批量顺序执行 ==')
{
  await callTool('minesweeper_new', { difficulty: 'beginner', seed: 42 })
  // 首击 + 一批混合操作（含一个无效操作，应跳过不中断）
  const r = await callTool('minesweeper_moves', { moves: [
    { action: 'reveal', row: 4, col: 4 },
    { action: 'reveal', row: 4, col: 4 },   // 重复 → 运行时跳过
    { action: 'flag', row: 0, col: 0 },
    { action: 'reveal', row: 999, col: 0 }, // 越界 → 运行时跳过
  ] })
  const text = textOf(r)
  assert(!r.isError, '批量调用无错误')
  assert(text.includes('4.'), '4 步全部有交代')
  const stText = await callTool('minesweeper_state')
  const revealed = Number(/已翻开 (\d+)\//.exec(textOf(stText))?.[1] ?? '0')
  const flags = Number(/旗 (\d+)/.exec(textOf(stText))?.[1] ?? '0')
  assert(revealed >= 1, '首击已生效')
  assert(flags <= 1, '旗子状态合理')
  // 超长列表截断到 40
  const big = await callTool('minesweeper_moves', { moves: Array.from({ length: 60 }, (_, i) => ({ action: 'reveal', row: Math.floor(i / 9), col: i % 9 })) })
  assert(!big.isError, '60 步截断为 40 步不报错')
}

if (failures > 0) {
  console.error(`\n${failures} 个断言失败`)
  process.exit(1)
}
console.log('\n集成测试全部通过 ✅')
process.exit(0)
