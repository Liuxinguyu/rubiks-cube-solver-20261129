# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Liuxinguyu/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Liuxinguyu/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A from-scratch Kociemba two-phase solver for the 3x3x3 cube, written by hand in
pure TypeScript (no dependencies, no network, no clock, no randomness). It
solves each set of 10 random scrambles as short as it can within a fixed node
budget, and writes one `solution.txt` per instance.

Entry for [Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
(prize pool $175, 1st $35, 50 paid places, deadline 2026-12-02 20:00 CST).

## How it works

`main.ts` is a single self-contained program (Node 22, run as
`node /bot/main.ts`):

- **Cube model** — cubie form (corner/edge permutation + orientation) with the
  six quarter-turns as permutation tables, parsed from the 54-letter Kociemba
  facelet string and verified by replaying every answer on the parsed cube.
- **Coordinates** — phase 1 tracks corner twist (3^7), edge flip (2^11) and
  the UD-slice edge positions (C(12,4)); phase 2 tracks corner permutation
  (8!), the eight U/D-edge permutation (8!) and the four slice-edge
  permutation (4!). All move tables and BFS pruning tables are derived from
  the move definitions at startup, not copied from anywhere.
- **Phase 1** — a beam search over the three phase-1 coordinates (width 2000,
  10000 on a second pass for hard cubes) collects up to 10 paths of at most
  12 moves into the phase-1 subgroup, shortest first.
- **Phase 2** — a depth-first search over the 10 subgroup moves
  (U, U2, U', D, D2, D', R2, L2, F2, B2) with a transposition table. Paths are
  tried in order of (phase-1 length + phase-2 lower bound), and branch and
  bound keeps only totals that beat the best so far. A tight phase-2 limit
  (lower bound + 3) is tried first so near-optimal phase-2 solutions win.
- **Determinism** — every cutoff is a fixed node budget. No wall clock, no
  randomness, no environment reads, so two executions write the same bytes.

## Practice result

`makefun grade-local` on the kit practice set (10 cubes, drand round
34353514), process driver:

- **Score 490,942** (mean 491 per cube); all 10 instances answered.
- Per instance: i001 592, i002 488, i003 524, i004 386, i005 556, i006 451,
  i007 472, i008 447, i009 481, i010 513. Solutions run 20–29 moves.
- **L1 regrade reproduced byte for byte** (deterministic).
- One run takes ~28 s for the whole set of 10 on this machine (limit 60 s);
  the program is a single 32 KB file, well under the 1 MiB repo limit.
- Self-test: `node main.ts --selftest` checks the model, the move tables
  against the cubie moves on scrambled states, the pruning tables, and solves
  a fixed 17-move scramble (23 moves).

## Layout

- `main.ts` — the whole solver (model, tables, search, driver, self-test).
- `LICENSE` — MIT.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
# writes out/<id>/solution.txt for every instance
```
