/**
 * dsh-minesweeper 客户端面板 —— 让人类玩家在 Web UI 里亲手玩扫雷。
 * 与 agent 的工具调用共享同一张棋盘（/minesweeper-agent/api）。
 *
 * 交互设计：
 *   - 非模态浮层：打开后点击聊天等其它区域不会关闭（右上角 ✕ 关闭）
 *   - 切换难度立即开新局（与原版扫雷一致）
 *   - 左键挖开 · 右键插旗 · 双击已翻开的数字格快翻（chord）
 *   - 每 2.5s 轮询；AI 落子的格子会闪烁高亮，状态栏显示最后一步归属
 *
 * 零构建：plain JS + React.createElement，由宿主 __ModuleLoader__ 加载。
 */
window.__ModuleLoader__.load({ id: 'dsh-minesweeper', factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
'use strict'

const React = require('react')
const h = React.createElement

const API = '/minesweeper-agent/api'

const NUM_COLORS = {
  1: '#1668dc', 2: '#2e9e44', 3: '#d93026', 4: '#1b3a8c',
  5: '#8a2be2', 6: '#0f8a8a', 7: '#444', 8: '#888',
}

const STYLES = `
.msa-rail { display:flex; align-items:center; gap:6px; border:0; background:transparent; color:inherit;
  cursor:pointer; padding:8px 10px; border-radius:8px; font:inherit; }
.msa-rail:hover { background:rgba(128,128,128,.15); }
.msa-rail-icon { font-size:18px; line-height:1; }
.msa-pop { position:fixed; left:64px; bottom:16px; z-index:80; background:#f5f0e6; color:#222;
  border:3px solid #b8ad98; border-radius:12px; box-shadow:0 12px 40px rgba(0,0,0,.35);
  padding:14px 16px; width:max-content; max-width:min(94vw, 1240px); max-height:88vh; overflow:auto;
  font-family:'Courier New', ui-monospace, monospace; }
.msa-head { display:flex; align-items:center; gap:10px; margin-bottom:10px; flex-wrap:wrap; }
.msa-title { font-weight:bold; font-size:15px; letter-spacing:1px; }
.msa-close { margin-left:auto; border:2px solid #8f866f; background:#fffdf7; color:#333;
  border-radius:6px; width:26px; height:26px; cursor:pointer; font-size:13px; line-height:1; }
.msa-close:hover { background:#ffdddd; }
.msa-btn { border:2px solid #8f866f; background:linear-gradient(#fffdf7,#efe8d8); color:#333;
  border-radius:6px; padding:4px 10px; cursor:pointer; font:inherit; font-size:13px; }
.msa-btn:hover { background:#fff; }
.msa-btn:disabled { opacity:.5; cursor:default; }
.msa-select { border:2px solid #8f866f; border-radius:6px; padding:4px 6px; font:inherit; font-size:13px; background:#fffdf7; }
.msa-status { margin-top:10px; font-size:13px; display:flex; gap:14px; flex-wrap:wrap; align-items:center; }
.msa-lastmove { margin-top:4px; font-size:12.5px; color:#555; min-height:1.2em; }
.msa-lastmove b { color:#1668dc; }
.msa-lastmove b.you { color:#2e9e44; }
.msa-note { margin-top:6px; font-size:12px; color:#8a5a00; min-height:1em; }
.msa-grid { display:grid; gap:2px; background:#cfc6ae; padding:4px; border-radius:6px;
  border:2px solid #b8ad98; width:max-content; }
.msa-cell { display:flex; align-items:center; justify-content:center;
  border:0; cursor:pointer; font-family:inherit; font-weight:bold; line-height:1;
  border-radius:3px; user-select:none; padding:0; }
.msa-cell.hidden { background:linear-gradient(#e8dfca,#d6cbae); box-shadow:inset -2px -2px 0 rgba(0,0,0,.12), inset 2px 2px 0 rgba(255,255,255,.55); }
.msa-cell.hidden:hover { background:#efe7d2; }
.msa-cell.revealed { background:#f2ecdd; cursor:default; }
.msa-cell.revealed.num { cursor:pointer; }
.msa-cell.boom { background:#ff8a7a; }
@keyframes msa-flash { 0% { outline:3px solid #ffb300; filter:brightness(1.45); }
  100% { outline:3px solid transparent; filter:none; } }
.msa-cell.flash { animation:msa-flash 1.6s ease-out; }
.msa-banner { margin-top:10px; font-size:14px; font-weight:bold; }
`

function injectStyles() {
  if (document.getElementById('msa-styles')) return
  const style = document.createElement('style')
  style.id = 'msa-styles'
  style.textContent = STYLES
  document.head.appendChild(style)
}

async function apiGet(path) {
  const res = await fetch(API + path, { cache: 'no-store' })
  return res.json()
}
async function apiPost(path, body) {
  const res = await fetch(API + path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  })
  return res.json()
}

function diffCells(prev, next) {
  if (!prev || !next || !prev.grid || prev.rows !== next.rows || prev.cols !== next.cols) return null
  const changed = []
  for (let r = 0; r < next.rows; r += 1) {
    for (let c = 0; c < next.cols; c += 1) {
      if (prev.grid[r][c] !== next.grid[r][c]) changed.push(r + ':' + c)
    }
  }
  return changed.length ? new Set(changed) : null
}

function Cell(props) {
  const { glyph, row, col, status, flash, cellSize, onReveal, onFlag, onChord } = props
  const hidden = glyph === '·'
  const isFlag = glyph === 'F'
  const revealed = !hidden && !isFlag
  const digit = revealed && glyph >= '1' && glyph <= '8'
  const terminal = status === 'won' || status === 'lost'
  const cls = ['msa-cell']
  if (glyph === '*') cls.push('boom')
  else if (revealed) cls.push('revealed', digit ? 'num' : '')
  else cls.push('hidden')
  if (flash) cls.push('flash')
  return h('button', {
    className: cls.join(' ').trim(),
    style: {
      width: cellSize, height: cellSize, fontSize: Math.max(11, Math.round(cellSize * 0.58)),
      color: digit ? NUM_COLORS[glyph] : undefined,
    },
    disabled: terminal,
    title: `(${row}, ${col})` + (digit ? ' —— 双击快翻' : ''),
    onClick: () => { if (!terminal && hidden) onReveal(row, col) },
    onDoubleClick: () => { if (!terminal && digit) onChord(row, col) },
    onContextMenu: (e) => { e.preventDefault(); if (!terminal) onFlag(row, col) },
  },
  // 经典扫雷观感：旗子用小红旗，0 邻雷的格子留空，地雷（含终局揭示）用地雷图标
  glyph === 'F' ? '🚩'
    : glyph === '0' ? ''
    : (glyph === '*' || glyph === '#') ? '💣'
    : glyph)
}

function MinePanel(props) {
  const [state, setState] = React.useState(null)
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [difficulty, setDifficulty] = React.useState('beginner')
  const [flash, setFlash] = React.useState(null)
  const [vw, setVw] = React.useState(window.innerWidth)
  const prevStateRef = React.useRef(null)

  // 视口变化时重算，保证任何难度下棋盘都完整可见
  React.useEffect(() => {
    const onResize = () => setVw(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 把新快照并入渲染，并对比出「别人刚动过的格子」用于闪烁高亮
  const applyState = React.useCallback((next) => {
    if (!next) return
    const changed = diffCells(prevStateRef.current, next)
    prevStateRef.current = next
    setState(next)
    if (changed) {
      setFlash(changed)
    }
  }, [])

  React.useEffect(() => {
    if (!flash) return
    const id = setTimeout(() => setFlash(null), 1700)
    return () => clearTimeout(id)
  }, [flash])

  const refresh = React.useCallback(async () => {
    try {
      const data = await apiGet('/state')
      if (data.state) applyState(data.state)
    } catch { /* 服务未就绪时静默 */ }
  }, [applyState])

  // 打开面板期间轮询，AI 的落子实时浮现并高亮
  React.useEffect(() => {
    let stopped = false
    refresh()
    const id = setInterval(() => { if (!stopped) refresh() }, 2500)
    return () => { stopped = true; clearInterval(id) }
  }, [refresh])

  const act = React.useCallback(async (path, body) => {
    setBusy(true)
    try {
      const data = await apiPost(path, body)
      if (data.state) applyState(data.state)
      setNote(data.note || data.error || '')
      setTimeout(() => setNote(''), 3500)
    } catch (error) {
      setNote('请求失败：' + error.message)
    } finally { setBusy(false) }
  }, [applyState])

  const switchDifficulty = (value) => {
    setDifficulty(value)
    act('/new', { difficulty: value })   // 与原版一致：切难度立即开新局
  }
  const reveal = (row, col) => busy ? null : act('/reveal', { row, col })
  const flag = (row, col) => busy ? null : act('/flag', { row, col })
  const chord = (row, col) => busy ? null : act('/chord', { row, col })

  const cells = []
  // 自适应格子尺寸：高级 16×30 也能整盘放进面板
  const cols = state ? state.cols : 9
  const panelMax = Math.min(vw * 0.94, 1240)
  const chrome = 32 + 6 + 8 + 4 + (cols - 1) * 2   // pop 内边距/边框 + grid 内边距/边框 + 列间隙
  const cellSize = Math.max(15, Math.min(26, Math.floor((panelMax - chrome) / cols)))
  if (state) {
    for (let r = 0; r < state.rows; r += 1) {
      for (let c = 0; c < state.cols; c += 1) {
        const key = r + ':' + c
        cells.push(h(Cell, {
          key, glyph: state.grid[r][c], row: r, col: c,
          status: state.status, flash: flash ? flash.has(key) : false, cellSize,
          onReveal: reveal, onFlag: flag, onChord: chord,
        }))
      }
    }
  }

  const banner = state && state.status === 'won' ? '🎉 全部排除！'
    : state && state.status === 'lost' ? '💥 踩雷了！' : ''

  const lastMoveText = (() => {
    const lm = state && state.lastMove
    if (!lm) return ''
    const who = lm.actor === 'human'
      ? h('b', { className: 'you' }, '你')
      : h('b', null, 'AI')
    const actionText = { new: '开新局', reveal: '挖开', flag: '插旗', chord: '快翻' }[lm.action]
    return h(React.Fragment, null, '最后一步：', who, ' ', actionText, lm.detail ? ' ' + lm.detail : '')
  })()

  return h('div', null,
    h('div', { className: 'msa-head' },
      h('span', { className: 'msa-title' }, '⛏ 扫雷 · 人机同棋盘'),
      h('select', {
        className: 'msa-select', value: difficulty,
        onChange: (e) => switchDifficulty(e.target.value),
        title: '切换难度将立即开新局',
      },
        h('option', { value: 'beginner' }, '初级 9×9'),
        h('option', { value: 'intermediate' }, '中级 16×16'),
        h('option', { value: 'expert' }, '高级 16×30')),
      h('button', { className: 'msa-btn', onClick: () => act('/new', { difficulty }), disabled: busy }, '重开'),
      props.onClose && h('button', { className: 'msa-close', onClick: props.onClose, title: '关闭面板' }, '✕')),
    state
      ? h('div', { className: 'msa-grid', style: { gridTemplateColumns: `repeat(${state.cols}, ${cellSize}px)` } }, cells)
      : h('div', null, '还没有对局 —— 选难度自动开局，或让 AI 用 minesweeper_new 开一局。'),
    state && h('div', { className: 'msa-status' },
      h('span', null, '💣 ' + state.mineCount),
      h('span', null, '🚩 ' + state.flagsUsed),
      h('span', null, '已翻开 ' + state.revealedCells + '/' + state.totalSafeCells),
      h('span', null, '⏱ ' + state.elapsedSeconds + 's')),
    state && h('div', { className: 'msa-lastmove' }, lastMoveText),
    banner && h('div', { className: 'msa-banner' }, banner, ' ',
      h('button', { className: 'msa-btn', onClick: () => act('/new', { difficulty }) }, '再来一局')),
    h('div', { className: 'msa-note' }, note || '左键挖开 · 右键插旗 · 双击数字格快翻'))
}

function PanelEntry(props) {
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => { injectStyles() }, [])

  return h(React.Fragment, null,
    h('button', {
      className: 'msa-rail', type: 'button', title: '扫雷（人机同棋盘）',
      'aria-label': '扫雷', 'aria-expanded': open, onClick: () => setOpen((v) => !v),
    },
      h('span', { className: 'msa-rail-icon', 'aria-hidden': true }, '⛏'),
      props.wide !== false && h('span', { className: 'msa-rail-copy' }, '扫雷')),
    open && h('div', { className: 'msa-pop', role: 'dialog', 'aria-label': '扫雷' },
      h(MinePanel, { onClose: () => setOpen(false) })))
}

exports.name = 'dsh-minesweeper/client'
exports.inject = ['slots']
exports.apply = function apply(ctx) {
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'minesweeper-agent', order: 5,
    label: () => '扫雷',
  }, (props) => h(PanelEntry, { wide: props?.wide !== false })))
}

return module.exports; } });
