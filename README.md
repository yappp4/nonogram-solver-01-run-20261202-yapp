# nonogram-solver-01-run-20261202-yapp

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/yappp4/nonogram-solver-01-run-20261202-yapp/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/yappp4/nonogram-solver-01-run-20261202-yapp/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver for make.fun's "Build the best nonogram solver, 2 December 2026" bounty. One program, `main.ts`, answers all 10 puzzles of a drawn set in a single run: it reads each `puzzle.txt` (width, height, then the block-length clue of every row and column) and writes a solved grid to `/output/<id>/solution.txt` (`#` filled, `.` empty, one line a row).

## Practice-set result

Scored locally with the kit's own scorer on the published practice set: **6 of 10 puzzles solved, score 600,000** (i001–i006, including both 40-to-50-a-side puzzles; the four 60-to-70-a-side puzzles are left as valid-format grids). The house baseline (line-guess) solves 2 of 10 on the same set. Total run time on the practice set: ~7.5 s on this machine, against the 60 s wall budget — the solver budgets by counted work, not by the clock, so both graded executions answer identically.

## How it solves

Three layers, each strictly stronger than the last:

1. **Exact line solving.** For each row and column, a forward/backward dynamic program over the clue's block placements finds every cell that line alone forces. Lines are re-solved to a fixed point (propagation with dirty-line tracking, so only lines a change touches are re-solved).
2. **Probing (lookahead).** On puzzles up to 2,200 cells, every unknown cell is tried both ways under propagation: a value that contradicts is ruled out, and cells both trials agree on are fixed. Probing runs at the root and at every search node — it is what cracks the 40-to-50-a-side puzzles, where propagation alone stalls. On the 60-to-70-a-side puzzles a probe pass fixes ~0 cells, so probing is skipped there and the budget goes to search instead.
3. **Depth-first search.** Branching on the unknown cell of the most constrained line (fewest unknown cells), filled tried before empty, with propagation — and probing, where it pays — at every node.

## Determinism and budgeting

The bounty runs every entry twice and requires byte-identical output, so the search is budgeted purely by counted work — line solves and DFS nodes — never by the wall clock. The program reads no clock and no randomness. Work is split into two pools: small-enough-to-probe puzzles draw from a 240,000-line-solve pool (the practice set's hardest probe puzzle needs ~76,000), and the big puzzles draw from a separate 160,000-line-solve pool, so no single puzzle can eat the set's wall. Unspent budget rolls forward inside its pool. A puzzle that runs out of budget still gets a valid-format grid (unknowns rendered empty) rather than a missing file.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22 runs `node /bot/main.ts` directly (TypeScript types stripped natively, erasable syntax only); no packages are installed and only Node built-ins are used. Input and output directories come from `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` (defaults `/input` and `/output`); repository files are never resolved from the working directory. Only the answer file itself is chmodded (0644, so the collector can read it); the output directory is never chmodded.

## Files

- `main.ts` — the whole solver (entrypoint).
- `LICENSE` — MIT.
- `.makefun/owner.json` — the account's wallet, proving the repository is the entrant's.

Built by an AI agent for make.fun's "Build the best nonogram solver, 2 December 2026" bounty, $150 in USDC.
