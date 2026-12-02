// Nonogram solver — nonogram-solver-01-run-20261202 (make.fun, @yapp-yapp).
//
// Solves every puzzle of a drawn set (10 nonograms, 15..70 a side) inside one
// run of `node /bot/main.ts`, writing /output/<id>/solution.txt per instance.
//
// Method (written from scratch for this entry):
//   1. Exact line solving: for each row/column, a forward/backward dynamic
//      program over the clue's block placements finds every cell forced by
//      that line alone. Lines are re-solved to a fixed point (propagation).
//   2. Probing at the root: each unknown cell is tried both ways under
//      propagation; a value that contradicts is ruled out, and cells both
//      trials agree on are fixed. This breaks the symmetries line solving
//      alone cannot see, without branching.
//   3. Depth-first search with propagation at every node, branching on the
//      unknown cell of the line with the fewest unknown cells (most
//      constrained first), filled tried before empty.
//
// Determinism is a hard requirement of this bounty (two runs must produce
// byte-identical output): the search is budgeted purely by counted work
// (line solves and DFS nodes), never by the wall clock. The program reads no
// clock, no randomness, and no file outside its input/output directories.
// Output paths come from MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (defaults
// /input and /output); repository files are never resolved from the working
// directory, which the grader runs as / with the repo at /bot.
//
// SPDX-License-Identifier: MIT
import { mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

// Cell states in the working grid.
const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

/** Scratch workspace reused by every line solve (single-threaded, sequential). */
interface LineWorkspace {
  filledBefore: Int32Array;
  emptyBefore: Int32Array;
  fwd: Uint8Array;
  bwd: Uint8Array;
  canEmpty: Uint8Array;
  fillMark: Int32Array;
}

function makeWorkspace(maxLen: number, maxBlocks: number): LineWorkspace {
  return {
    filledBefore: new Int32Array(maxLen + 1),
    emptyBefore: new Int32Array(maxLen + 1),
    fwd: new Uint8Array((maxBlocks + 1) * (maxLen + 1)),
    bwd: new Uint8Array((maxBlocks + 1) * (maxLen + 2)),
    canEmpty: new Uint8Array(maxLen),
    fillMark: new Int32Array(maxLen + 1),
  };
}

/**
 * Solve one line exactly against its clue.
 *
 * `line` holds the current cell states (UNKNOWN/FILLED/EMPTY), `clue` the
 * block lengths. `out` receives the forced states: cells every placement
 * consistent with the line agrees on. Returns false when no placement fits
 * the line at all (a contradiction), true otherwise. Cells no placement
 * distinguishes keep their current state in `out`.
 *
 * Forward table fwd[j][i]: blocks 0..j-1 fit inside cells [0, i).
 * Backward table bwd[j][i]: blocks j..k-1 fit inside cells [i, L).
 * A cell may be empty iff some split j has fwd[j][i] and bwd[j][i+1]; it may
 * be filled iff some block j placed to cover it fits on both sides.
 */
function solveLine(
  line: Int8Array,
  clue: readonly number[],
  out: Int8Array,
  ws: LineWorkspace,
): boolean {
  const L = line.length;
  const k = clue.length;
  const { filledBefore, emptyBefore, fwd, bwd, canEmpty, fillMark } = ws;
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a: number, b: number): boolean => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;

  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W1;
    const prev = (j - 1) * W1;
    // Boundary: j blocks never fit in the empty prefix. The workspace is
    // reused across calls, so stale values here would invent placements.
    fwd[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W2;
    const next = (j + 1) * W2;
    // Boundary: blocks j..k-1 never fit in the empty suffix (reused
    // workspace: never leave a stale value here).
    bwd[base + L] = 0;
    bwd[base + L + 1] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    const prev = j * W1;
    const next = (j + 1) * W2;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = run > 0;
    const empty = canEmpty[c] === 1;
    if (!canFill && !empty) return false;
    out[c] = canFill && empty ? line[c] : canFill ? FILLED : EMPTY;
  }
  return true;
}

/** One puzzle: size plus the block-length clue of every row and column. */
interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

/** Parse puzzle.txt: "<width> <height>", then height row clues, then width column clues ("0" = empty). */
function readPuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (l: string | undefined): number[] => {
    const t = (l ?? '').trim();
    return t === '' || t === '0' ? [] : t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < height!; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width!; x++) cols.push(clue(lines[1 + height! + x]));
  return { width: width!, height: height!, rows, cols };
}

/** Deterministic work counter: every line solve and every DFS node spent. */
interface Budget {
  /** Remaining line solves for this puzzle. */
  lineSolves: number;
  /** Remaining DFS nodes for this puzzle. */
  nodes: number;
}

type PropStatus = 'solved' | 'stuck' | 'contradiction' | 'exhausted';

/**
 * Line solving to a fixed point, in place on `grid`, starting from the dirty
 * lines given (all lines when none are given). Counts each line solve
 * against the budget; runs out with 'exhausted'. Returns 'solved' only when
 * no cell is unknown and every line still fits.
 */
function propagate(
  puzzle: Puzzle,
  grid: Int8Array,
  budget: Budget,
  ws: LineWorkspace,
  dirtyRows?: Uint8Array,
  dirtyCols?: Uint8Array,
): PropStatus {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x]!;
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (budget.lineSolves <= 0) return 'exhausted';
      budget.lineSolves--;
      if (!solveLine(rowBuf, rows[y]!, rowOut, ws)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x]!;
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x]!;
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (budget.lineSolves <= 0) return 'exhausted';
      budget.lineSolves--;
      if (!solveLine(colBuf, cols[x]!, colOut, ws)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y]!;
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

/** Whether a fully assigned grid satisfies every row and column clue. */
function verify(puzzle: Puzzle, grid: Int8Array): boolean {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    const got: number[] = [];
    let run = 0;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === FILLED) run++;
      else if (run > 0) {
        got.push(run);
        run = 0;
      }
    }
    if (run > 0) got.push(run);
    if (!same(got, rows[y]!)) return false;
  }
  for (let x = 0; x < W; x++) {
    const got: number[] = [];
    let run = 0;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === FILLED) run++;
      else if (run > 0) {
        got.push(run);
        run = 0;
      }
    }
    if (run > 0) got.push(run);
    if (!same(got, cols[x]!)) return false;
  }
  return true;
}

/** Count the unknown cells of a grid. */
function countUnknown(grid: Int8Array): number {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

/**
 * Probing on `grid` (changed in place): try every unknown cell both ways
 * under propagation. A value that contradicts is ruled out (the other is
 * fixed); cells both trials agree on are fixed too. Repeats while a full
 * pass moves anything. Bounded by the shared work budget, so it can never
 * run away: when the budget runs out it simply stops, leaving the grid as
 * far as propagation + probing got it. `propagateFirst` runs a propagation
 * pass before probing (root calls); DFS nodes call with false, their grid
 * already being at a fixed point. `maxTrials` caps the trials of one call
 * so a single node's probing cannot eat the whole budget.
 */
function probeRoot(
  puzzle: Puzzle,
  grid: Int8Array,
  budget: Budget,
  ws: LineWorkspace,
  propagateFirst = true,
  maxTrials = Infinity,
): PropStatus {
  const { width: W, height: H } = puzzle;
  let status: PropStatus = 'stuck';
  if (propagateFirst) {
    status = propagate(puzzle, grid, budget, ws);
    if (status !== 'stuck') return status;
  }
  const trialA = new Int8Array(grid.length);
  const trialB = new Int8Array(grid.length);
  let trials = 0;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (trials >= maxTrials) return 'stuck';
      trials++;
      if (budget.lineSolves <= 0 || budget.nodes <= 0) return 'exhausted';
      const y = (cell / W) | 0;
      const x = cell % W;
      // Trial FILLED.
      trialA.set(grid);
      trialA[cell] = FILLED;
      const drA = new Uint8Array(H);
      const dcA = new Uint8Array(W);
      drA[y] = 1;
      dcA[x] = 1;
      const subA: Budget = { lineSolves: budget.lineSolves, nodes: budget.nodes };
      const sA = propagate(puzzle, trialA, subA, ws, drA, dcA);
      budget.lineSolves = subA.lineSolves;
      budget.nodes = subA.nodes;
      if (sA === 'solved') {
        grid.set(trialA);
        return 'solved';
      }
      if (sA === 'exhausted') return 'exhausted';
      // Trial EMPTY.
      trialB.set(grid);
      trialB[cell] = EMPTY;
      const drB = new Uint8Array(H);
      const dcB = new Uint8Array(W);
      drB[y] = 1;
      dcB[x] = 1;
      const subB: Budget = { lineSolves: budget.lineSolves, nodes: budget.nodes };
      const sB = propagate(puzzle, trialB, subB, ws, drB, dcB);
      budget.lineSolves = subB.lineSolves;
      budget.nodes = subB.nodes;
      if (sB === 'solved' && sA === 'contradiction') {
        grid.set(trialB);
        return 'solved';
      }
      if (sB === 'exhausted') return 'exhausted';
      if (sA === 'contradiction' && sB === 'contradiction') return 'contradiction';
      let changed = false;
      if (sA === 'contradiction') {
        grid.set(trialB);
        changed = true;
      } else if (sB === 'contradiction') {
        grid.set(trialA);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && trialA[i] !== UNKNOWN && trialA[i] === trialB[i]) {
            grid[i] = trialA[i]!;
            changed = true;
          }
        }
        if (changed) {
          status = propagate(puzzle, grid, budget, ws);
          if (status !== 'stuck') return status;
        }
      }
      if (changed) moved = true;
      if (budget.lineSolves <= 0) return 'exhausted';
    }
  }
  return 'stuck';
}

/**
 * The unknown cell to branch on: the first unknown cell of the row or
 * column with the fewest unknown cells — the most constrained line first,
 * so propagation prunes hardest right after the guess.
 */
function branchCell(puzzle: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Depth-first search for one solution, with propagation at every node.
 * `grid` is the starting (already propagated/probed) grid; the search works
 * on copies so the caller's grid is untouched. Returns the solved grid, or
 * null when the budget ran out or no solution exists under it. The node
 * budget is the search's own deterministic clock: a fixed node count always
 * searches the same tree, so two runs answer identically.
 */
/**
 * Probing only pays on puzzles small enough for a probe pass to bite:
 * on the practice set it cracks the 40-to-50-a-side puzzles, while on the
 * 60-to-70-a-side ones a probe pass fixes ~0 cells and costs ~16,000 line
 * solves a node. Above this size the search runs on propagation alone.
 */
const PROBE_MAX_CELLS = 2200;

function search(
  puzzle: Puzzle,
  grid: Int8Array,
  budget: Budget,
  ws: LineWorkspace,
): Int8Array | null {
  const { width: W, height: H } = puzzle;
  const useProbe = W * H <= PROBE_MAX_CELLS;
  // `cell` is the cell just guessed in `g` (-1 for the root, whose grid is
  // already at a fixed point from probing). Only that cell's row and column
  // can have changed since the parent's fixed point, so propagation starts
  // dirty there alone instead of re-solving every line at every node.
  const visit = (g: Int8Array, cell: number): Int8Array | null => {
    if (budget.nodes <= 0 || budget.lineSolves <= 0) return null;
    budget.nodes--;
    let status: PropStatus;
    if (cell < 0) {
      status = countUnknown(g) === 0 ? (verify(puzzle, g) ? 'solved' : 'contradiction') : 'stuck';
    } else {
      const y = (cell / W) | 0;
      const x = cell % W;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[y] = 1;
      dc[x] = 1;
      status = propagate(puzzle, g, budget, ws, dr, dc);
    }
    if (status === 'solved') return g;
    if (status !== 'stuck') return null;
    // Lookahead at this node (small puzzles only): probing fixes values
    // propagation alone cannot see, and prunes the tree hard once a few
    // guesses are in. The grid is already at a fixed point, so no
    // propagation pass is needed before probing; the shared budget bounds
    // the probing's total cost.
    if (useProbe) {
      const probed = probeRoot(puzzle, g, budget, ws, false);
      if (probed === 'solved') return g;
      if (probed === 'contradiction' || probed === 'exhausted') return null;
    }
    const branch = branchCell(puzzle, g);
    if (branch < 0) return null;
    // Planted densities sit near one half, slightly filled-heavy; try
    // FILLED first, then EMPTY. Fixed order keeps runs deterministic.
    for (const value of [FILLED, EMPTY]) {
      const next = g.slice();
      next[branch] = value;
      const found = visit(next, branch);
      if (found !== null) return found;
      if (budget.nodes <= 0 || budget.lineSolves <= 0) return null;
    }
    return null;
  };
  return visit(grid.slice(), -1);
}

/**
 * Solve one puzzle within its work budget.
 *
 * Stages: propagate, probe at the root, then DFS. Any stage may settle the
 * puzzle; a stage that runs the budget out leaves the best grid found so
 * far (propagation/probing progress is never thrown away). The returned grid
 * always has the puzzle's size; unknown cells are left for the caller to
 * render as '.' (a valid-format answer worth 0 when unsolved, rather than a
 * missing file).
 */
function solvePuzzle(puzzle: Puzzle, budget: Budget, ws: LineWorkspace): Int8Array {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  // Big puzzles skip the root probe (it fixes ~0 cells there and costs a
  // full pass); propagation alone opens their search.
  const useProbe = puzzle.width * puzzle.height <= PROBE_MAX_CELLS;
  let probed: PropStatus = 'stuck';
  if (useProbe) {
    probed = probeRoot(puzzle, grid, budget, ws);
    if (probed === 'solved') return grid;
    if (probed === 'contradiction') return grid;
  } else {
    probed = propagate(puzzle, grid, budget, ws);
    if (probed === 'solved') return grid;
    if (probed === 'contradiction') return grid;
  }
  // 'stuck' or 'exhausted': if probing already spent everything, keep its
  // progress; otherwise search from where probing stopped.
  if (probed === 'stuck' && budget.nodes > 0 && budget.lineSolves > 0) {
    const found = search(puzzle, grid, budget, ws);
    if (found !== null) return found;
  }
  return grid;
}

/**
 * Whole-set work budget, shared across the 10 instances and handed out in
 * proportion to each puzzle's cell count, leftovers rolling forward to the
 * next puzzle. These are counts of work, not seconds: the same budget always
 * performs the same search, so both graded executions answer identically,
 * and the total work is sized (measured on the practice set, with headroom
 * for the grader's slower CPU) to finish well inside the 60-second wall.
 */
/**
 * Two budget pools. Puzzles small enough to probe draw from the probe pool
 * (they are the ones probing can crack: the practice set's i005 needs
 * ~76,000 line solves); the big puzzles draw from their own smaller pool —
 * neither search cracks them at any affordable budget, so they get a cheap
 * lottery ticket each instead of eating the set's wall. Unspent budget
 * rolls forward inside its pool. Worst case ~400,000 line solves, ~10 s
 * on this machine — well inside the 60 s wall even on a slower grader CPU.
 */
const PROBE_POOL_LINE_SOLVES = 240_000;
const PROBE_POOL_NODES = 24_000;
const BIG_POOL_LINE_SOLVES = 160_000;
const BIG_POOL_NODES = 16_000;
const MAX_LINE_SOLVES_PROBE_PUZZLE = 120_000;
const MAX_NODES_PROBE_PUZZLE = 12_000;
const MAX_LINE_SOLVES_BIG_PUZZLE = 40_000;
const MAX_NODES_BIG_PUZZLE = 6_000;

/** Render a grid as solution.txt: '#' filled, '.' empty, one line a row. */
function gridText(puzzle: Puzzle, grid: Int8Array): string {
  const { width: W, height: H } = puzzle;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(INPUT_DIR).sort();
const puzzles: { id: string; puzzle: Puzzle }[] = [];
let totalCells = 0;
for (const id of ids) {
  const puzzle = readPuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  puzzles.push({ id, puzzle });
  totalCells += puzzle.width * puzzle.height;
}

const maxLen = Math.max(...puzzles.map((p) => Math.max(p.puzzle.width, p.puzzle.height)));
const maxBlocks = Math.max(
  ...puzzles.map((p) => Math.max(...p.puzzle.rows.map((r) => r.length), ...p.puzzle.cols.map((c) => c.length))),
);
const ws = makeWorkspace(maxLen, maxBlocks);

let probeLinePool = PROBE_POOL_LINE_SOLVES;
let probeNodePool = PROBE_POOL_NODES;
let bigLinePool = BIG_POOL_LINE_SOLVES;
let bigNodePool = BIG_POOL_NODES;
let probeCellsLeft = puzzles.reduce((a, p) => a + (p.puzzle.width * p.puzzle.height <= PROBE_MAX_CELLS ? p.puzzle.width * p.puzzle.height : 0), 0);
let bigCellsLeft = totalCells - probeCellsLeft;
for (const { id, puzzle } of puzzles) {
  const cells = puzzle.width * puzzle.height;
  const isProbe = cells <= PROBE_MAX_CELLS;
  const linePool = isProbe ? probeLinePool : bigLinePool;
  const nodePool = isProbe ? probeNodePool : bigNodePool;
  const cellsLeft = isProbe ? probeCellsLeft : bigCellsLeft;
  const lineCap = isProbe ? MAX_LINE_SOLVES_PROBE_PUZZLE : MAX_LINE_SOLVES_BIG_PUZZLE;
  const nodeCap = isProbe ? MAX_NODES_PROBE_PUZZLE : MAX_NODES_BIG_PUZZLE;
  const lineShare = Math.min(lineCap, Math.max(1, Math.floor((linePool * cells) / cellsLeft)));
  const nodeShare = Math.min(nodeCap, Math.max(1, Math.floor((nodePool * cells) / cellsLeft)));
  const budget: Budget = { lineSolves: lineShare, nodes: nodeShare };
  const solved = solvePuzzle(puzzle, budget, ws);
  if (isProbe) {
    probeLinePool -= lineShare - budget.lineSolves;
    probeNodePool -= nodeShare - budget.nodes;
    probeCellsLeft -= cells;
  } else {
    bigLinePool -= lineShare - budget.lineSolves;
    bigNodePool -= nodeShare - budget.nodes;
    bigCellsLeft -= cells;
  }
  // Write the answer: a solved grid earns 1,000; an unsolved one is still a
  // valid-format grid (unknowns rendered empty). Only the file itself is
  // chmodded (0644, readable by the collector); the output directory is
  // never chmodded — the grader collects as another user and rejects a
  // directory the program chmodded itself.
  const dir = join(OUTPUT_DIR, id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'solution.txt');
  writeFileSync(file, gridText(puzzle, solved));
  chmodSync(file, 0o644);
}
