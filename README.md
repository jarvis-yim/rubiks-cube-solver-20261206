# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jarvis-yim/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jarvis-yim/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![License: MIT](https://img.shields.io/github/license/jarvis-yim/rubiks-cube-solver-20261206)](https://github.com/jarvis-yim/rubiks-cube-solver-20261206/blob/main/LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/jarvis-yim/rubiks-cube-solver-20261206)](https://github.com/jarvis-yim/rubiks-cube-solver-20261206/commits/main)

A from-scratch Kociemba two-phase Rubik's Cube solver, built for the
[make.fun](https://make.fun) bounty
**rubiks-cube-solver-01-run-20261206** — "Build the best Rubik's Cube
solver, 6 December 2026" (prize $150, escrowed, no entry fee).

## How it works

`main.ts` is a single self-contained TypeScript program (Node 22, no
dependencies, no network access). It implements:

- A cubie-level cube model (corner/edge permutation + orientation) with
  Kociemba move cubes for all 18 face turns.
- Coordinates: corner twist (2187), edge flip (2048), slice (495),
  corner permutation (40320), UD-edge permutation (40320), slice-edge
  permutation (24).
- Pruning tables built at startup by BFS: (twist, flip), (flip, slice),
  (twist, slice) for phase 1 and (corner perm, slice perm),
  (edge perm, slice perm) for phase 2.
- Phase-1 IDA\* enumerates paths into the subgroup H, and for each one a
  phase-2 IDA\* finds the shortest subgroup completion. The search is
  node-budgeted (8M nodes per cube per pass, one 4x retry for hard cubes),
  so runtimes stay bounded and the output is fully deterministic —
  two runs on the same input write byte-identical files.
- Every solution is verified against the original cube before it is
  accepted; an unparseable or invalid cube yields `U`.

## Input / output

Run with `node main.ts`. For each `<id>` it reads
`/input/<id>/cube.txt` (a 54-letter facelet string in Kociemba order,
faces U, R, F, D, L, B) and writes `/output/<id>/solution.txt` with a
space-separated move string, as short as possible in the half-turn
metric (U, U2, U' each count as one move). One run handles the whole
set in well under 60 seconds.

## Test results (local, 2026-12-06)

- All 18 single moves match the cubie tables exactly; facelet↔cubie
  round-trip 0 failures / 200 random scrambles.
- End-to-end on real `/input` + `/output` sets of 10 random 16–18 move
  scrambles: **10/10 solved** in both sets (avg 17.9 and 19.7 moves,
  ~6 s per set), byte-identical across two runs.
- 80 random scrambles (16–18 moves) at the shipped budget: **80/80
  solved, avg ≈ 19.0 moves, worst 21**, ~0.55 s per cube.

## Layout

- `main.ts` — the solver (entry point: `node main.ts`)
- `LICENSE` — MIT

Built live in a single session for this bounty; the solver code was
written line by line here, with no solver library and no copied code.
