// src/index.ts
import Schema from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";

// src/game/config.ts
var DIFFICULTIES = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert: { rows: 16, cols: 30, mines: 99 }
};
var DIFFICULTY_LABELS = {
  beginner: "\u521D\u7EA7",
  intermediate: "\u4E2D\u7EA7",
  expert: "\u9AD8\u7EA7"
};
function getNeighbors(position, rows, cols) {
  const neighbors = [];
  for (let row = position.row - 1; row <= position.row + 1; row += 1) {
    for (let col = position.col - 1; col <= position.col + 1; col += 1) {
      if ((row !== position.row || col !== position.col) && row >= 0 && row < rows && col >= 0 && col < cols) {
        neighbors.push({ row, col });
      }
    }
  }
  return neighbors;
}
function getSafePositions(position, rows, cols) {
  return [position, ...getNeighbors(position, rows, cols)];
}

// src/game/board.ts
function createBoard(configOrDifficulty) {
  const config = typeof configOrDifficulty === "string" ? DIFFICULTIES[configOrDifficulty] : configOrDifficulty;
  return Array.from(
    { length: config.rows },
    (_, row) => Array.from({ length: config.cols }, (_2, col) => ({
      row,
      col,
      isMine: false,
      adjacentMines: 0,
      isRevealed: false,
      isFlagged: false,
      exploded: false
    }))
  );
}
function shuffle(items, rng) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.max(0, Math.min(0.999999, rng())) * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}
function calculateAdjacentMines(board) {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  return board.map((row) => row.map((cell) => ({
    ...cell,
    adjacentMines: getNeighbors(cell, rows, cols).filter(({ row: neighborRow, col: neighborCol }) => board[neighborRow][neighborCol].isMine).length
  })));
}
function placeMines(board, first, rng = Math.random, requestedMineCount) {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const configuredMineCount = Math.min(
    board.flat().length - 1,
    Math.max(0, requestedMineCount ?? inferMineCount(board))
  );
  const safeKeys = new Set(getSafePositions(first, rows, cols).map(({ row, col }) => `${row}:${col}`));
  const candidates = board.flat().filter((cell) => !safeKeys.has(`${cell.row}:${cell.col}`));
  const selected = shuffle(candidates, rng).slice(0, configuredMineCount);
  const mineKeys = new Set(selected.map(({ row, col }) => `${row}:${col}`));
  return calculateAdjacentMines(board.map((row) => row.map((cell) => ({
    ...cell,
    isMine: mineKeys.has(`${cell.row}:${cell.col}`)
  }))));
}
function inferMineCount(board) {
  const total = board.flat().length;
  if (total === 81) return 10;
  if (total === 256) return 40;
  if (total === 480) return 99;
  return Math.max(1, Math.floor(total * 0.12));
}
function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 | 0;
    let t = state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// src/game/gameLogic.ts
function cloneBoard(board) {
  return board.map((row) => row.map((cell) => ({ ...cell })));
}
function isValid(board, row, col) {
  return row >= 0 && row < board.length && col >= 0 && col < (board[0]?.length ?? 0);
}
function countFlags(board) {
  return board.flat().filter((cell) => cell.isFlagged).length;
}
function revealCell(board, row, col) {
  if (!isValid(board, row, col)) return { board, hitMine: false, revealedCount: 0 };
  const target = board[row][col];
  if (target.isFlagged || target.isRevealed) return { board, hitMine: false, revealedCount: 0 };
  const nextBoard = cloneBoard(board);
  if (target.isMine) {
    nextBoard[row][col].isRevealed = true;
    nextBoard[row][col].exploded = true;
    return { board: nextBoard, hitMine: true, revealedCount: 1 };
  }
  const queue = [{ row, col }];
  const visited = /* @__PURE__ */ new Set();
  let revealedCount = 0;
  while (queue.length > 0) {
    const position = queue.shift();
    const key = `${position.row}:${position.col}`;
    if (visited.has(key) || !isValid(nextBoard, position.row, position.col)) continue;
    visited.add(key);
    const cell = nextBoard[position.row][position.col];
    if (cell.isFlagged || cell.isRevealed || cell.isMine) continue;
    cell.isRevealed = true;
    revealedCount += 1;
    if (cell.adjacentMines === 0) {
      queue.push(...getNeighbors(cell, nextBoard.length, nextBoard[0].length));
    }
  }
  return { board: nextBoard, hitMine: false, revealedCount };
}
function chordCell(board, row, col) {
  if (!isValid(board, row, col)) return { board, hitMine: false, revealedCount: 0 };
  const target = board[row][col];
  if (!target.isRevealed || target.isMine || target.adjacentMines === 0) {
    return { board, hitMine: false, revealedCount: 0 };
  }
  const neighbors = getNeighbors(target, board.length, board[0]?.length ?? 0);
  const flaggedCount = neighbors.filter(({ row: neighborRow, col: neighborCol }) => board[neighborRow][neighborCol].isFlagged).length;
  if (flaggedCount !== target.adjacentMines) return { board, hitMine: false, revealedCount: 0 };
  let nextBoard = board;
  let revealedCount = 0;
  for (const neighbor of neighbors) {
    const cell = nextBoard[neighbor.row][neighbor.col];
    if (cell.isFlagged || cell.isRevealed) continue;
    const result = revealCell(nextBoard, neighbor.row, neighbor.col);
    nextBoard = result.board;
    revealedCount += result.revealedCount;
    if (result.hitMine) return { board: nextBoard, hitMine: true, revealedCount };
  }
  return { board: nextBoard, hitMine: false, revealedCount };
}
function toggleFlag(board, row, col, mineCount) {
  if (!isValid(board, row, col)) return board;
  const cell = board[row][col];
  if (cell.isRevealed) return board;
  if (!cell.isFlagged && countFlags(board) >= mineCount) return board;
  const nextBoard = cloneBoard(board);
  nextBoard[row][col].isFlagged = !nextBoard[row][col].isFlagged;
  return nextBoard;
}
function revealAllMines(board) {
  return board.map((row) => row.map((cell) => cell.isMine ? { ...cell, isRevealed: true } : { ...cell }));
}
function hasWon(board) {
  return board.flat().every((cell) => cell.isMine || cell.isRevealed);
}

// src/session.ts
var MIN_SIDE = 5;
var MAX_ROWS = 24;
var MAX_COLS = 40;
function createRoundId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
var MineSession = class {
  id = createRoundId();
  difficulty;
  custom;
  config;
  seed;
  board;
  rng;
  status = "idle";
  startedAtMs = 0;
  endedAtMs = 0;
  constructor(options = {}) {
    const { rows, cols, mines } = options;
    if (rows !== void 0 || cols !== void 0 || mines !== void 0) {
      if (rows === void 0 || cols === void 0 || mines === void 0) {
        throw new Error("\u81EA\u5B9A\u4E49\u68CB\u76D8\u9700\u8981\u540C\u65F6\u63D0\u4F9B rows\u3001cols\u3001mines");
      }
      if (!Number.isInteger(rows) || !Number.isInteger(cols) || !Number.isInteger(mines)) {
        throw new Error("rows/cols/mines \u5FC5\u987B\u662F\u6574\u6570");
      }
      if (rows < MIN_SIDE || rows > MAX_ROWS) throw new Error(`rows \u5FC5\u987B\u5728 ${MIN_SIDE}~${MAX_ROWS} \u4E4B\u95F4`);
      if (cols < MIN_SIDE || cols > MAX_COLS) throw new Error(`cols \u5FC5\u987B\u5728 ${MIN_SIDE}~${MAX_COLS} \u4E4B\u95F4`);
      if (mines < 1 || mines > rows * cols - 9) {
        throw new Error(`mines \u5FC5\u987B\u5728 1~${rows * cols - 9} \u4E4B\u95F4\uFF08\u9700\u4E3A\u9996\u51FB\u4FDD\u7559\u5B89\u5168\u533A\uFF09`);
      }
      this.difficulty = "beginner";
      this.custom = true;
      this.config = { rows, cols, mines };
    } else {
      this.difficulty = options.difficulty ?? "beginner";
      if (!(this.difficulty in DIFFICULTIES)) throw new Error(`\u672A\u77E5\u96BE\u5EA6: ${this.difficulty}`);
      this.custom = false;
      this.config = DIFFICULTIES[this.difficulty];
    }
    this.seed = options.seed;
    this.rng = options.seed === void 0 ? Math.random : seededRng(options.seed);
    this.board = createBoard(this.config);
  }
  get currentStatus() {
    return this.status;
  }
  get isTerminal() {
    return this.status === "won" || this.status === "lost";
  }
  reveal(row, col) {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error("row/col \u5FC5\u987B\u662F\u6574\u6570");
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 };
    const sourceBoard = this.status === "idle" ? placeMines(this.board, { row, col }, this.rng, this.config.mines) : this.board;
    if (this.status === "idle") {
      this.startedAtMs = Date.now();
      this.status = "playing";
    }
    const result = revealCell(sourceBoard, row, col);
    if (!result.hitMine && result.revealedCount === 0) {
      if (!this.hasAnyRevealed()) {
        this.status = "idle";
        this.startedAtMs = 0;
      }
      return { changed: false, hitMine: false, revealedCount: 0 };
    }
    this.board = result.hitMine ? revealAllMines(result.board) : result.board;
    if (result.hitMine) {
      this.finish("lost");
    } else if (hasWon(this.board)) {
      this.finish("won");
    }
    return { changed: true, hitMine: result.hitMine, revealedCount: result.revealedCount };
  }
  flag(row, col, action = "toggle") {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error("row/col \u5FC5\u987B\u662F\u6574\u6570");
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 };
    const before = countFlags(this.board);
    let nextBoard = toggleFlag(this.board, row, col, this.config.mines);
    if (nextBoard !== this.board) {
      const cell = nextBoard[row][col];
      if (action === "place" && !cell.isFlagged) nextBoard = this.board;
      if (action === "remove" && cell.isFlagged) nextBoard = this.board;
    }
    const after = countFlags(nextBoard);
    this.board = nextBoard;
    return { changed: after !== before, hitMine: false, revealedCount: 0 };
  }
  chord(row, col) {
    if (!Number.isInteger(row) || !Number.isInteger(col)) throw new Error("row/col \u5FC5\u987B\u662F\u6574\u6570");
    if (this.isTerminal) return { changed: false, hitMine: false, revealedCount: 0 };
    const result = chordCell(this.board, row, col);
    if (!result.hitMine && result.revealedCount === 0) {
      return { changed: false, hitMine: false, revealedCount: 0 };
    }
    this.board = result.hitMine ? revealAllMines(result.board) : result.board;
    if (result.hitMine) {
      this.finish("lost");
    } else if (hasWon(this.board)) {
      this.finish("won");
    }
    return { changed: true, hitMine: result.hitMine, revealedCount: result.revealedCount };
  }
  snapshot() {
    const flat = this.board.flat();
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
      seed: this.seed
    };
  }
  gameOverRecord() {
    const snap = this.snapshot();
    return {
      roundId: snap.roundId,
      difficulty: snap.difficulty,
      outcome: snap.status === "won" ? "won" : "lost",
      elapsedSeconds: snap.elapsedSeconds,
      mineCount: snap.mineCount,
      flagsUsed: snap.flagsUsed,
      revealedCells: snap.revealedCells
    };
  }
  finish(outcome) {
    this.status = outcome;
    this.endedAtMs = Date.now();
  }
  hasAnyRevealed() {
    return this.board.flat().some((cell) => cell.isRevealed);
  }
  elapsedSeconds() {
    if (this.startedAtMs === 0) return 0;
    const end = this.endedAtMs !== 0 ? this.endedAtMs : Date.now();
    return Math.floor((end - this.startedAtMs) / 1e3);
  }
};

// src/service.ts
var MinesweeperService = class {
  constructor(defaultDifficulty = "beginner") {
    this.defaultDifficulty = defaultDifficulty;
  }
  session = null;
  announcedRound = null;
  lastMove = null;
  get current() {
    return this.session;
  }
  /** 最近一次行动（含操作者），供面板显示对战节奏 */
  getLastMove() {
    return this.lastMove;
  }
  /** 当前快照；无对局时返回 null */
  snapshot() {
    return this.session ? this.session.snapshot() : null;
  }
  /**
   * 若当前对局已终局且尚未广播过，返回其记录（并标记已广播）。
   * 调用方负责把它变成 minesweeper/game-over 事件。
   */
  drainGameOver() {
    const s = this.session;
    if (!s || !s.isTerminal || s.id === this.announcedRound) return null;
    this.announcedRound = s.id;
    return s.gameOverRecord();
  }
  newGame(options = {}, actor = "agent") {
    const resolved = { difficulty: this.defaultDifficulty, ...options };
    try {
      this.session = new MineSession(resolved);
      const snap = this.session.snapshot();
      this.lastMove = { actor, action: "new", detail: `${snap.rows}\xD7${snap.cols}/${snap.mineCount}\u96F7` };
      return {};
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  reveal(row, col, actor = "agent") {
    const s = this.requireSession();
    if (typeof s === "string") return { changed: false, note: s };
    try {
      const outcome = s.reveal(row, col);
      if (!outcome.changed) return { changed: false, note: "\u8BE5\u683C\u65E0\u6CD5\u6316\u5F00\uFF08\u5DF2\u7FFB\u5F00\u3001\u5DF2\u63D2\u65D7\u3001\u5750\u6807\u8D8A\u754C\u6216\u5BF9\u5C40\u5DF2\u7ED3\u675F\uFF09\u3002" };
      this.lastMove = { actor, action: "reveal", detail: `(${row}, ${col})` };
      return { changed: true };
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) };
    }
  }
  flag(row, col, action = "toggle", actor = "agent") {
    const s = this.requireSession();
    if (typeof s === "string") return { changed: false, note: s };
    try {
      const outcome = s.flag(row, col, action);
      if (!outcome.changed) return { changed: false, note: "\u6807\u8BB0\u672A\u53D8\u5316\uFF08\u8D8A\u754C\u3001\u5DF2\u7FFB\u5F00\u6216\u65D7\u6570\u5DF2\u8FBE\u4E0A\u9650\uFF09\u3002" };
      this.lastMove = { actor, action: "flag", detail: `(${row}, ${col})${action !== "toggle" ? " " + action : ""}` };
      return { changed: true };
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) };
    }
  }
  chord(row, col, actor = "agent") {
    const s = this.requireSession();
    if (typeof s === "string") return { changed: false, note: s };
    try {
      const outcome = s.chord(row, col);
      if (!outcome.changed) return { changed: false, note: "\u5FEB\u7FFB\u672A\u751F\u6548\uFF08\u76EE\u6807\u4E0D\u662F\u5DF2\u7FFB\u5F00\u7684\u6570\u5B57\u683C\uFF0C\u6216\u5468\u56F4\u65D7\u6570\u4E0E\u6570\u5B57\u4E0D\u7B26\uFF09\u3002" };
      this.lastMove = { actor, action: "chord", detail: `(${row}, ${col})` };
      return { changed: true };
    } catch (error) {
      return { changed: false, note: error instanceof Error ? error.message : String(error) };
    }
  }
  /**
   * 确定性自动求解：反复应用两条 100% 可靠的经典规则直到无进展 ——
   *   A. 旗数 == 数字 → 快翻剩余隐藏邻格（必然安全）
   *   B. 隐藏格数 + 旗数 == 数字 → 给全部隐藏邻格插旗（必然是雷）
   * 只做可证明的推理，从不猜测；把机械步骤从 LLM 挪到服务端，大幅减少往返。
   * 注意：若人类插了错旗，规则会被带偏（与经典扫雷一致）。
   */
  autoStep(actor = "agent", maxRounds = 500) {
    const s = this.requireSession();
    if (typeof s === "string") return { rounds: 0, revealed: 0, flagged: 0, chords: 0 };
    let revealed = 0;
    let flagged = 0;
    let chords = 0;
    let rounds = 0;
    for (; rounds < maxRounds; rounds += 1) {
      if (s.isTerminal) break;
      const snap = s.snapshot();
      let progressed = false;
      scan: for (let r = 0; r < snap.rows; r += 1) {
        for (let c = 0; c < snap.cols; c += 1) {
          const cell = snap.board[r][c];
          if (!cell.isRevealed || cell.isMine || cell.adjacentMines === 0) continue;
          const neighbors = getNeighbors(cell, snap.rows, snap.cols);
          const hidden = neighbors.filter(({ row, col }) => !snap.board[row][col].isRevealed && !snap.board[row][col].isFlagged);
          const flags = neighbors.filter(({ row, col }) => snap.board[row][col].isFlagged).length;
          if (hidden.length === 0) continue;
          if (flags === cell.adjacentMines) {
            const out = s.chord(r, c);
            if (out.changed) {
              chords += 1;
              revealed += out.revealedCount;
              progressed = true;
              break scan;
            }
          } else if (flags + hidden.length === cell.adjacentMines) {
            for (const { row, col } of hidden) {
              const out = s.flag(row, col, "place");
              if (out.changed) flagged += 1;
            }
            progressed = true;
            break scan;
          }
        }
      }
      if (!progressed) break;
    }
    return { rounds, revealed, flagged, chords };
  }
  /** 有对局返回实例；无对局返回提示文案（调用方 typeof 收窄） */
  requireSession() {
    return this.session ?? "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u5F00\u5C40\uFF08\u9762\u677F\u70B9\u300C\u65B0\u5C40\u300D\uFF0C\u6216\u8BA9\u6A21\u578B\u8C03 minesweeper_new\uFF09\u3002";
  }
};

// src/render.ts
var HIDDEN = "\xB7";
var FLAG = "F";
var EXPLODED = "*";
var MINE_REVEALED = "#";
function pad2(value) {
  return String(value).padStart(2, " ");
}
function cellGlyph(snapshot, row, col) {
  const cell = snapshot.board[row][col];
  if (cell.exploded) return EXPLODED;
  if (cell.isFlagged && !cell.isRevealed) return FLAG;
  if (cell.isRevealed) {
    if (cell.isMine) return MINE_REVEALED;
    return String(cell.adjacentMines);
  }
  if (isTerminal(snapshot.status) && cell.isMine) return MINE_REVEALED;
  return HIDDEN;
}
function isTerminal(status) {
  return status === "won" || status === "lost";
}
function visibleGlyph(snapshot, row, col) {
  return cellGlyph(snapshot, row, col);
}
function renderBoard(snapshot) {
  const lines = [];
  lines.push("   " + Array.from({ length: snapshot.cols }, (_, col) => pad2(col)).join(" "));
  for (let row = 0; row < snapshot.rows; row += 1) {
    const cells = Array.from({ length: snapshot.cols }, (_, col) => ` ${cellGlyph(snapshot, row, col)} `).join("");
    lines.push(`${pad2(row)} ${cells}`);
  }
  return lines.join("\n");
}
function renderFooter(snapshot) {
  const statusText = {
    idle: "\u672A\u5F00\u5C40\uFF08\u9996\u6B21\u6316\u5F00\u5C06\u5E03\u96F7\u5E76\u5F00\u59CB\u8BA1\u65F6\uFF1B\u9996\u51FB\u5FC5\u5B89\u5168\uFF09",
    playing: "\u8FDB\u884C\u4E2D",
    won: "\u80DC\u5229",
    lost: "\u5931\u8D25"
  };
  const parts = [
    `${snapshot.custom ? "\u81EA\u5B9A\u4E49" : DIFFICULTY_LABELS[snapshot.difficulty]}`,
    `${snapshot.rows}x${snapshot.cols}`,
    `\u96F7 ${snapshot.mineCount}`,
    `\u65D7 ${snapshot.flagsUsed}`,
    `\u5DF2\u7FFB\u5F00 ${snapshot.revealedCells}/${snapshot.totalCells - snapshot.mineCount}`,
    `\u7528\u65F6 ${snapshot.elapsedSeconds}s`,
    `\u72B6\u6001 ${statusText[snapshot.status]}`
  ];
  if (snapshot.seed !== void 0) parts.push(`seed=${snapshot.seed}`);
  return parts.join(" | ");
}
function renderView(snapshot) {
  const sections = [renderBoard(snapshot), renderFooter(snapshot)];
  if (snapshot.status === "won") {
    sections.push(`\u{1F389} \u5168\u90E8\u5B89\u5168\u683C\u5DF2\u7FFB\u5F00\uFF01\u7528\u65F6 ${snapshot.elapsedSeconds} \u79D2\u3002\u53EF\u7528 minesweeper_new \u5F00\u4E0B\u4E00\u5C40\u3002`);
  } else if (snapshot.status === "lost") {
    sections.push("\u{1F4A5} \u8E29\u96F7\uFF0C\u672C\u5C40\u7ED3\u675F\uFF08# \u4E3A\u5168\u90E8\u5730\u96F7\u4F4D\u7F6E\uFF09\u3002\u53EF\u603B\u7ED3\u7ECF\u9A8C\u540E\u7528 minesweeper_new \u91CD\u5F00\u3002");
  }
  return sections.join("\n\n");
}
function summarizeRecord(record) {
  const result = record.outcome === "won" ? "\u80DC\u5229" : "\u5931\u8D25";
  return `\u626B\u96F7\u5BF9\u5C40\u7ED3\u675F\uFF1A${record.difficulty} | ${result} | \u7528\u65F6 ${record.elapsedSeconds}s | \u96F7 ${record.mineCount}`;
}

// src/routes.ts
var ROUTE_PREFIX = "/minesweeper-agent/api";
var BODY_LIMIT_BYTES = 4 * 1024;
var FLAG_ACTIONS = ["toggle", "place", "remove"];
function isSameOrigin(req) {
  const host = req.headers.host;
  if (!host) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  const referer = req.headers.referer;
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  return false;
}
function sendJson(res, status, value) {
  res.writeHead(status, { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function serializeState(svc) {
  const snap = svc.snapshot();
  if (!snap) return null;
  const grid = [];
  for (let row = 0; row < snap.rows; row += 1) {
    const line = [];
    for (let col = 0; col < snap.cols; col += 1) line.push(visibleGlyph(snap, row, col));
    grid.push(line);
  }
  return {
    roundId: snap.roundId,
    status: snap.status,
    difficulty: snap.difficulty,
    custom: snap.custom,
    rows: snap.rows,
    cols: snap.cols,
    mineCount: snap.mineCount,
    flagsUsed: snap.flagsUsed,
    revealedCells: snap.revealedCells,
    totalSafeCells: snap.totalCells - snap.mineCount,
    elapsedSeconds: snap.elapsedSeconds,
    seed: snap.seed ?? null,
    lastMove: svc.getLastMove(),
    grid
  };
}
function mountGameRoutes(ctx, svc, onGameOver) {
  ;
  ctx.inject(
    ["webServer"],
    (host) => {
      host.effect(
        () => host.webServer.register({
          kind: "prefix",
          path: ROUTE_PREFIX,
          handler: (req, res) => {
            void handle(req, res, svc, onGameOver);
          }
        }),
        "dsh-minesweeper: http routes"
      );
    }
  );
}
async function handle(req, res, svc, onGameOver) {
  let subPath = "/";
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    subPath = url.pathname.slice(ROUTE_PREFIX.length) || "/";
  } catch {
    sendJson(res, 400, { error: "bad request url" });
    return;
  }
  try {
    if (req.method === "GET" && (subPath === "/" || subPath === "/state")) {
      sendJson(res, 200, { ok: true, state: serializeState(svc), note: svc.snapshot() ? void 0 : "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return;
    }
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: "untrusted origin" });
      return;
    }
    const bodyText = await readBody(req);
    let body = {};
    if (bodyText.trim()) {
      body = JSON.parse(bodyText);
    }
    const respond = (note) => {
      onGameOver();
      sendJson(res, 200, { ok: true, state: serializeState(svc), note });
    };
    switch (subPath) {
      case "/new": {
        const options = {};
        for (const key of ["difficulty", "rows", "cols", "mines", "seed"]) {
          if (body[key] !== void 0 && body[key] !== null && body[key] !== "") options[key] = body[key];
        }
        for (const key of ["rows", "cols", "mines", "seed"]) {
          if (options[key] !== void 0) options[key] = Number(options[key]);
        }
        const result = svc.newGame(options, "human");
        if (result.error) {
          onGameOver();
          sendJson(res, 200, { ok: false, error: result.error, state: serializeState(svc) });
          return;
        }
        respond();
        return;
      }
      case "/reveal": {
        const result = svc.reveal(Number(body.row), Number(body.col), "human");
        respond(result.note);
        return;
      }
      case "/flag": {
        const action = body.action ?? "toggle";
        if (!FLAG_ACTIONS.includes(action)) {
          sendJson(res, 200, { ok: false, error: `\u65E0\u6548\u7684 action\uFF1A\u201C${action}\u201D` });
          return;
        }
        const result = svc.flag(Number(body.row), Number(body.col), action, "human");
        respond(result.note);
        return;
      }
      case "/chord": {
        const result = svc.chord(Number(body.row), Number(body.col), "human");
        respond(result.note);
        return;
      }
      default:
        sendJson(res, 404, { error: `unknown action: ${subPath}` });
    }
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
  }
}

// src/index.ts
var configSchema = Schema.object({
  defaultDifficulty: Schema.union(["beginner", "intermediate", "expert"]).default("beginner")
});
var Config = configSchema;
var name = "dsh-minesweeper";
var inject = ["tools"];
var VALID_DIFFICULTIES = Object.keys(DIFFICULTIES);
var FLAG_ACTIONS2 = ["toggle", "place", "remove"];
var TEXT_OUTPUT = {
  schema: { type: "string" },
  render: (_args, value) => [{ type: "text", text: value }]
};
function apply(ctx, config) {
  const initialDifficulty = config?.defaultDifficulty ?? "beginner";
  if (!VALID_DIFFICULTIES.includes(initialDifficulty)) {
    throw new Error(`invalid minesweeper config: unknown difficulty "${initialDifficulty}"`);
  }
  const svc = new MinesweeperService(initialDifficulty);
  function announceGameOver() {
    const record = svc.drainGameOver();
    if (record) {
      ctx.emit("minesweeper/game-over", record);
      console.log(`[dsh-minesweeper] game over: ${summarizeRecord(record)}`);
    }
  }
  mountGameRoutes(ctx, svc, announceGameOver);
  ctx.tools.register(defineTool({
    name: "minesweeper_new",
    description: "\u5F00\u59CB\u4E00\u5C40\u65B0\u7684\u626B\u96F7\u3002\u53EF\u6307\u5B9A\u96BE\u5EA6\u6216\u81EA\u5B9A\u4E49\u68CB\u76D8\u5C3A\u5BF8\uFF0C\u53EF\u9009\u968F\u673A\u79CD\u5B50\u4EE5\u590D\u73B0\u5BF9\u5C40\u3002\u6CE8\u610F\uFF1A\u9762\u677F\u4E0A\u7684\u73A9\u5BB6\u4E0E\u4F60\u5171\u7528\u8FD9\u5F20\u68CB\u76D8\u3002",
    parameters: {
      difficulty: {
        type: "string",
        enum: VALID_DIFFICULTIES,
        description: `\u96BE\u5EA6\uFF08beginner=9x9/10\u96F7, intermediate=16x16/40\u96F7, expert=16x30/99\u96F7\uFF09\uFF1B\u4E0E\u81EA\u5B9A\u4E49\u5C3A\u5BF8\u4E8C\u9009\u4E00\uFF0C\u90FD\u7F3A\u7701\u65F6\u4F7F\u7528\u63D2\u4EF6\u914D\u7F6E\u7684\u9ED8\u8BA4\u96BE\u5EA6`
      },
      rows: { type: "number", description: "\u81EA\u5B9A\u4E49\u884C\u6570(5~24)\uFF0C\u9700\u4E0E cols\u3001mines \u540C\u65F6\u63D0\u4F9B\uFF0C\u4F18\u5148\u4E8E difficulty" },
      cols: { type: "number", description: "\u81EA\u5B9A\u4E49\u5217\u6570(5~40)" },
      mines: { type: "number", description: "\u81EA\u5B9A\u4E49\u96F7\u6570(1 ~ rows*cols-9)" },
      seed: { type: "number", description: "\u53EF\u9009\u968F\u673A\u79CD\u5B50\uFF1B\u76F8\u540C\u79CD\u5B50+\u76F8\u540C\u64CD\u4F5C\u5E8F\u5217\u53EF\u590D\u73B0\u540C\u4E00\u5C40" }
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const result = svc.newGame({
        difficulty: args.difficulty,
        rows: args.rows,
        cols: args.cols,
        mines: args.mines,
        seed: args.seed
      });
      if (result.error) return `\u5F00\u5C40\u5931\u8D25\uFF1A${result.error}`;
      const snap = svc.snapshot();
      return [
        `\u65B0\u5BF9\u5C40\u5DF2\u5C31\u7EEA\uFF08${snap.rows}x${snap.cols}\uFF0C\u96F7 ${snap.mineCount}\uFF09\u3002\u9996\u6B21\u6316\u5F00\u4EFB\u610F\u683C\u5B50\u5373\u5E03\u96F7\u5F00\u5C40\uFF08\u9996\u51FB\u53CA\u5176\u5468\u56F4\u4E00\u5708\u4FDD\u8BC1\u5B89\u5168\uFF09\u3002\u5F53\u524D\u76D8\u9762\uFF1A`,
        renderView(snap),
        snap.seed !== void 0 ? `\uFF08seed=${snap.seed}\uFF09` : ""
      ].filter(Boolean).join("\n\n");
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_state",
    description: "\u67E5\u770B\u5F53\u524D\u626B\u96F7\u76D8\u9762\uFF08\u4E0D\u542B\u672A\u7FFB\u5F00\u683C\u5B50\u7684\u5730\u96F7\u4FE1\u606F\uFF09\u3002\u4EBA\u7C7B\u73A9\u5BB6\u53EF\u80FD\u6B63\u5728\u540C\u4E00\u68CB\u76D8\u4E0A\u884C\u52A8\uFF0C\u91CD\u8981\u51B3\u7B56\u524D\u5148\u770B\u4E00\u773C\u6700\u65B0\u72B6\u6001\u3002",
    parameters: {},
    output: TEXT_OUTPUT,
    async execute() {
      const snap = svc.snapshot();
      if (!snap) {
        return [
          "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002",
          "\u63D0\u793A\uFF1Aminesweeper_reveal \u7684 row/col \u53C2\u8003\u76D8\u9762\u4E0A\u7684\u884C\u5217\u5750\u6807\uFF1B\u9996\u6B21\u6316\u5F00\u5FC5\u5B89\u5168\u3002"
        ].join("\n");
      }
      return renderView(snap);
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_reveal",
    description: "\u6316\u5F00\u6307\u5B9A\u683C\u5B50\u7684\u626B\u96F7\u64CD\u4F5C\u3002\u8E29\u96F7\u5373\u8F93\uFF1B\u7FFB\u5F00\u5168\u90E8\u5B89\u5168\u683C\u5373\u80DC\u3002",
    parameters: {
      row: { type: "number", required: true, description: "\u884C\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" },
      col: { type: "number", required: true, description: "\u5217\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" }
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002";
      const result = svc.reveal(args.row, args.col, "agent");
      announceGameOver();
      const view = renderView(svc.snapshot());
      return result.changed ? view : [result.note ?? "\u64CD\u4F5C\u672A\u751F\u6548\u3002", view].join("\n\n");
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_flag",
    description: "\u5728\u6307\u5B9A\u683C\u5B50\u63D2\u65D7/\u62D4\u65D7\u3002\u65D7\u6570\u4E0D\u80FD\u8D85\u8FC7\u603B\u96F7\u6570\uFF1B\u5DF2\u7FFB\u5F00\u7684\u683C\u5B50\u4E0D\u80FD\u63D2\u65D7\u3002",
    parameters: {
      row: { type: "number", required: true, description: "\u884C\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" },
      col: { type: "number", required: true, description: "\u5217\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" },
      action: { type: "string", enum: FLAG_ACTIONS2, description: "\u63D2\u65D7\u65B9\u5F0F\uFF0C\u9ED8\u8BA4 toggle" }
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002";
      const action = args.action ?? "toggle";
      const result = svc.flag(args.row, args.col, action, "agent");
      announceGameOver();
      const view = renderView(svc.snapshot());
      return result.changed ? view : [result.note ?? "\u6807\u8BB0\u672A\u53D8\u5316\u3002", view].join("\n\n");
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_chord",
    description: "\u5FEB\u7FFB\uFF08chord\uFF09\uFF1A\u5728\u5DF2\u7FFB\u5F00\u7684\u6570\u5B57\u683C\u4E0A\uFF0C\u82E5\u5176\u5468\u56F4\u65D7\u6570\u6070\u597D\u7B49\u4E8E\u8BE5\u6570\u5B57\uFF0C\u5219\u540C\u65F6\u6316\u5F00\u5176\u4F59\u76F8\u90BB\u683C\u3002\u6570\u5B57\u4E0E\u65D7\u4E0D\u7B26\u65F6\u4E0D\u751F\u6548\u3002",
    parameters: {
      row: { type: "number", required: true, description: "\u884C\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" },
      col: { type: "number", required: true, description: "\u5217\u53F7\uFF08\u4ECE 0 \u5F00\u59CB\uFF09" }
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002";
      const result = svc.chord(args.row, args.col, "agent");
      announceGameOver();
      const view = renderView(svc.snapshot());
      return result.changed ? view : [result.note ?? "\u5FEB\u7FFB\u672A\u751F\u6548\u3002", view].join("\n\n");
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_auto",
    description: "\u81EA\u52A8\u6267\u884C\u6240\u6709 100% \u786E\u5B9A\u7684\u673A\u68B0\u6B65\u9AA4\u5E76\u8FED\u4EE3\u5230\u65E0\u8FDB\u5C55\uFF1A\u65D7\u6570\u6EE1\u8DB3\u7684\u6570\u5B57\u683C\u5FEB\u7FFB\u3001\u5269\u4F59\u9690\u85CF\u683C\u6070\u4E3A\u96F7\u6570\u7684\u81EA\u52A8\u63D2\u65D7\u3002\u53EA\u505A\u53EF\u8BC1\u660E\u7684\u63A8\u7406\u3001\u7EDD\u4E0D\u731C\u6D4B\uFF08\u9664\u975E\u76D8\u9762\u4E0A\u6709\u4EBA\u7C7B\u63D2\u7684\u9519\u65D7\uFF09\u3002\u6BCF\u6B21\u63A8\u7406\u540E\u5148\u8C03\u5B83\u6E05\u7406\u673A\u68B0\u6B65\u9AA4\uFF0C\u518D\u4E13\u6CE8\u771F\u6B63\u9700\u8981\u52A8\u8111\u7684\u90E8\u5206\u3002",
    parameters: {},
    output: TEXT_OUTPUT,
    async execute() {
      if (!svc.snapshot()) return "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002";
      const stats = svc.autoStep("agent");
      announceGameOver();
      const snap = svc.snapshot();
      const summary = `auto \u5B8C\u6210\uFF1A${stats.rounds} \u8F6E\u8FED\u4EE3\uFF0C\u5FEB\u7FFB ${stats.chords} \u6B21\uFF08\u6316\u5F00 ${stats.revealed} \u683C\uFF09\uFF0C\u63D2\u65D7 ${stats.flagged} \u9762\u3002`;
      if (snap.status === "won") return [summary, renderView(snap)].join("\n\n");
      if (snap.status === "lost") return [summary, "\uFF08\u76D8\u9762\u4E0A\u5B58\u5728\u9519\u8BEF\u65D7\u5B50\u5BFC\u81F4 auto \u8BEF\u5224\u8E29\u96F7\uFF09", renderView(snap)].join("\n\n");
      return [summary, "\u5269\u4F59\u4E3A\u9700\u8981\u63A8\u7406\u6216\u731C\u6D4B\u7684\u90E8\u5206\uFF1A", renderView(snap)].join("\n\n");
    }
  }));
  ctx.tools.register(defineTool({
    name: "minesweeper_moves",
    description: "\u6279\u91CF\u6309\u987A\u5E8F\u6267\u884C\u591A\u6B65\u64CD\u4F5C\uFF08reveal/flag/chord\uFF09\uFF0C\u9047\u7EC8\u5C40\u63D0\u524D\u505C\u6B62\u3002\u628A\u4F60\u786E\u5B9A\u7684\u591A\u4E2A\u63A8\u7406\u4E00\u6B21\u6027\u63D0\u4EA4\uFF0C\u907F\u514D\u9010\u683C\u5F80\u8FD4\u3002",
    parameters: {
      moves: {
        type: "array",
        required: true,
        description: "\u6309\u6267\u884C\u987A\u5E8F\u6392\u5217\u7684\u64CD\u4F5C\u5217\u8868\uFF0C\u6700\u591A 40 \u6B65",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            action: { type: "string", enum: ["reveal", "flag", "chord"], description: "\u64CD\u4F5C\u7C7B\u578B" },
            row: { type: "integer", required: true, description: "\u884C\u53F7" },
            col: { type: "integer", required: true, description: "\u5217\u53F7" },
            flagAction: { type: "string", enum: ["toggle", "place", "remove"], description: "action=flag \u65F6\u53EF\u9009\uFF0C\u9ED8\u8BA4 place" }
          }
        }
      }
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!svc.snapshot()) return "\u5F53\u524D\u6CA1\u6709\u5BF9\u5C40\u3002\u8BF7\u5148\u8C03\u7528 minesweeper_new \u5F00\u5C40\u3002";
      const moves = args.moves.slice(0, 40);
      const log = [];
      for (const [i, mv] of moves.entries()) {
        if (svc.snapshot().status === "won" || svc.snapshot().status === "lost") {
          log.push(`${i + 1}. \u5BF9\u5C40\u5DF2\u7ED3\u675F\uFF0C\u5269\u4F59 ${moves.length - i} \u6B65\u672A\u6267\u884C`);
          break;
        }
        let result;
        if (mv.action === "reveal") result = svc.reveal(mv.row, mv.col, "agent");
        else if (mv.action === "chord") result = svc.chord(mv.row, mv.col, "agent");
        else result = svc.flag(mv.row, mv.col, mv.flagAction ?? "place", "agent");
        const tag = mv.action === "flag" ? `${mv.action}(${mv.flagAction ?? "place"})` : mv.action;
        log.push(`${i + 1}. ${tag} (${mv.row},${mv.col}) \u2192 ${result.changed ? "ok" : "\u8DF3\u8FC7\uFF1A" + (result.note ?? "\u65E0\u6548\u679C")}`);
        if (result.changed && svc.snapshot().status === "lost") break;
      }
      announceGameOver();
      const snap = svc.snapshot();
      return [log.join("\n"), renderView(snap)].join("\n\n");
    }
  }));
  try {
    ctx.systemPrompt.section({
      name: "minesweeper-strategy",
      order: 105,
      text: [
        "\u626B\u96F7\u63D2\u4EF6\uFF08minesweeper_* \u5DE5\u5177\uFF09\u9AD8\u6548\u73A9\u6CD5\uFF1A",
        "- \u6BCF\u6B21\u76D8\u9762\u53D8\u5316\u540E\u5148\u8C03 minesweeper_auto\uFF1A\u5B83\u4F1A\u5728\u670D\u52A1\u7AEF\u8FED\u4EE3\u6267\u884C\u5168\u90E8\u786E\u5B9A\u6027\u6B65\u9AA4\uFF08\u5FEB\u7FFB+\u81EA\u52A8\u63D2\u65D7\uFF09\uFF0C\u7EDD\u4E0D\u731C\u6D4B\u3002",
        "- auto \u540E\u82E5\u672A\u7EC8\u5C40\uFF0C\u628A\u4F60\u80FD\u786E\u5B9A\u7684\u591A\u6B65\u63A8\u7406\u5408\u5E76\u6210\u4E00\u6B21 minesweeper_moves \u6279\u91CF\u63D0\u4EA4\uFF1B\u4E0D\u8981\u9010\u683C\u8C03 reveal\u3002",
        "- \u53EA\u5728\u5269\u4F59\u5C40\u9762\u9700\u8981\u771F\u6B63\u63A8\u7406\u6216\u731C\u6D4B\u65F6\u9010\u6B65\u601D\u8003\uFF1B\u9664\u975E\u7528\u6237\u8981\u6C42\u8BE6\u7EC6\u63A8\u7406\uFF0C\u6BCF\u6B65\u8BF4\u660E\u63A7\u5236\u5728\u4E00\u53E5\u8BDD\u4EE5\u5185\u3002",
        "- \u5BF9\u624B\u662F\u4EBA\u7C7B\u73A9\u5BB6\uFF08\u540C\u4E00\u68CB\u76D8\uFF09\uFF1A\u884C\u52A8\u524D\u5148 minesweeper_state \u83B7\u53D6\u6700\u65B0\u5C40\u9762\uFF0C\u907F\u514D\u57FA\u4E8E\u8FC7\u671F\u89C6\u56FE\u63A8\u7406\u3002"
      ].join("\n")
    });
  } catch {
  }
  console.log(`[dsh-minesweeper] ready \u2014 7 tools + human panel routes registered, default difficulty: ${initialDifficulty}`);
}
Object.assign(apply, {
  inject: ["tools"],
  Config: configSchema
});
export {
  Config,
  apply,
  inject,
  name
};
