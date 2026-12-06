// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// One program answers 10 instances: each /input/<id>/cube.txt holds a
// 54-letter facelet string (Kociemba order, faces U, R, F, D, L, B); the
// program writes /output/<id>/solution.txt with a move string that solves
// it, as short as possible in the half-turn metric.
//
// Method: a from-scratch Kociemba two-phase solver. All move tables and
// pruning tables are built at startup by breadth-first search, so nothing
// large is shipped. The search is budgeted by node count only (never the
// wall clock), so two executions write byte-identical outputs.
//
// Node 22+ runs this file as it is (erasable TypeScript only, no imports
// beyond the standard library, no network, no environment reads).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Cube model (cubie level)
// ---------------------------------------------------------------------------

// Faces: 0=U, 1=R, 2=F, 3=D, 4=L, 5=B.
const FACE_LETTERS = ["U", "R", "F", "D", "L", "B"];
const FACE_INDEX: Record<string, number> = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// Corners: 0=URF, 1=UFL, 2=ULB, 3=UBR, 4=DFR, 5=DLF, 6=DBL, 7=DRB.
// Edges: 0=UR, 1=UF, 2=UL, 3=UB, 4=DR, 5=DF, 6=DL, 7=DB,
//        8=FR, 9=FL, 10=BL, 11=BR.
// Facelet indices (Kociemba order: U 0-8, R 9-17, F 18-26, D 27-35,
// L 36-44, B 45-53). In each corner list the first facelet is the U/D one;
// in each edge list the first facelet is the U/D one (UD edges) or the
// F/B one (middle-slice edges).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];

// Clockwise quarter-turn move cubes (Kociemba's moveCube), indexed by face.
// newCp[i] = cp[CP[face][i]]; newCo[i] = (co[CP[face][i]] + CO[face][i]) % 3,
// and the same pattern for edges with EO modulo 2.
const CP_MOVE: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_MOVE: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_MOVE: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO_MOVE: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply one clockwise quarter turn of a face, in place on the arrays.
function applyFaceTo(cp: number[], co: number[], ep: number[], eo: number[], face: number): void {
  const cpm = CP_MOVE[face];
  const com = CO_MOVE[face];
  const epm = EP_MOVE[face];
  const eom = EO_MOVE[face];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    ncp[i] = cp[cpm[i]];
    nco[i] = (co[cpm[i]] + com[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    nep[i] = ep[epm[i]];
    neo[i] = (eo[epm[i]] + eom[i]) % 2;
  }
  for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}

// Apply one of the 18 moves (move = face * 3 + power - 1, power 1..3) in place.
function applyMoveTo(cp: number[], co: number[], ep: number[], eo: number[], move: number): void {
  const face = (move / 3) | 0;
  const power = (move % 3) + 1;
  for (let k = 0; k < power; k++) applyFaceTo(cp, co, ep, eo, face);
}

function applyMovesToCubie(c: Cubie, moves: number[]): Cubie {
  const r = cloneCubie(c);
  for (const m of moves) applyMoveTo(r.cp, r.co, r.ep, r.eo, m);
  return r;
}

// ---------------------------------------------------------------------------
// Facelet string -> cubie conversion
// ---------------------------------------------------------------------------

// Colour of each cubie, as a sorted key, for identification.
const CORNER_COLORS: number[][] = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 1, 5],
  [1, 2, 3], [2, 3, 4], [3, 4, 5], [1, 3, 5],
];
const EDGE_COLORS: number[][] = [
  [0, 1], [0, 2], [0, 4], [0, 5], [1, 3], [2, 3],
  [3, 4], [3, 5], [1, 2], [2, 4], [4, 5], [1, 5],
];

function colorKey(colors: number[]): string {
  return colors.slice().sort((a, b) => a - b).join(",");
}

const CORNER_BY_COLORS = new Map<string, number>();
const EDGE_BY_COLORS = new Map<string, number>();
for (let i = 0; i < 8; i++) CORNER_BY_COLORS.set(colorKey(CORNER_COLORS[i]), i);
for (let i = 0; i < 12; i++) EDGE_BY_COLORS.set(colorKey(EDGE_COLORS[i]), i);

// A facelet string holds 54 letters, one per facelet in Kociemba order.
// A letter names the face the sticker belongs to in the solved state.
export function faceletsToCubie(text: string): Cubie {
  const s = text.replace(/\s+/g, "");
  if (s.length !== 54) throw new Error("cube.txt must hold 54 facelets");
  const f: number[] = new Array<number>(54);
  const count = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 54; i++) {
    const v = FACE_INDEX[s[i]];
    if (v === undefined) throw new Error("bad facelet letter: " + s[i]);
    f[i] = v;
    count[v]++;
  }
  for (let c = 0; c < 6; c++) if (count[c] !== 9) throw new Error("each colour must appear 9 times");
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const cols = [f[fl[0]], f[fl[1]], f[fl[2]]];
    const id = CORNER_BY_COLORS.get(colorKey(cols));
    if (id === undefined) throw new Error("bad corner colours");
    cp[i] = id;
    // Orientation: the slot holding the U/D-coloured sticker (0, 1 or 2).
    let ori = -1;
    for (let j = 0; j < 3; j++) if (cols[j] === 0 || cols[j] === 3) { ori = j; break; }
    if (ori < 0) throw new Error("corner without a U/D colour");
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const cols = [f[fl[0]], f[fl[1]]];
    const id = EDGE_BY_COLORS.get(colorKey(cols));
    if (id === undefined) throw new Error("bad edge colours");
    ep[i] = id;
    // Orientation: 0 when the primary facelet holds the cubie's
    // orienting colour -- U/D for a U/D edge, F/B for a middle-slice
    // edge. (The primary facelet is the U/D one for U/D positions and
    // the F/B one for slice positions, but the cubie at a position can
    // be of either kind, so the test must use the cubie's kind.)
    const primary = cols[0];
    if (id >= 8) eo[i] = primary === 2 || primary === 5 ? 0 : 1;
    else eo[i] = primary === 0 || primary === 3 ? 0 : 1;
  }
  // Parity / orientation-sum validation.
  let twistSum = 0;
  for (let i = 0; i < 8; i++) twistSum += co[i];
  if (twistSum % 3 !== 0) throw new Error("corner orientation sum is not 0 mod 3");
  let flipSum = 0;
  for (let i = 0; i < 12; i++) flipSum += eo[i];
  if (flipSum % 2 !== 0) throw new Error("edge orientation sum is not even");
  if (permParity(cp) !== permParity(ep)) throw new Error("corner/edge parity mismatch");
  return { cp, co, ep, eo };
}

function permParity(p: number[]): number {
  let inversions = 0;
  for (let i = 0; i < p.length; i++)
    for (let j = i + 1; j < p.length; j++)
      if (p[i] > p[j]) inversions++;
  return inversions % 2;
}

// Cubie -> facelet string (used by the self-test, not by the solver run).
export function cubieToFacelets(c: Cubie): string {
  const f: string[] = new Array<string>(54);
  // Centres never move.
  for (let face = 0; face < 6; face++) f[face * 9 + 4] = FACE_LETTERS[face];
  // For each corner position, the cubie there contributes its three
  // colours, rotated by its orientation: with orientation o, the sticker
  // at facelet slot j is the cubie's home colour (j - o) mod 3.
  for (let i = 0; i < 8; i++) {
    const cubie = c.cp[i];
    const fl = CORNER_FACELET[i];
    const homeCols = homeCornerColors(cubie);
    for (let j = 0; j < 3; j++) {
      f[fl[j]] = FACE_LETTERS[homeCols[(j - c.co[i] + 6) % 3]];
    }
  }
  for (let i = 0; i < 12; i++) {
    const cubie = c.ep[i];
    const fl = EDGE_FACELET[i];
    const homeCols = homeEdgeColors(cubie);
    // Edge orientation 0 keeps the home order, 1 swaps the two stickers.
    f[fl[0]] = FACE_LETTERS[homeCols[c.eo[i] % 2]];
    f[fl[1]] = FACE_LETTERS[homeCols[1 - (c.eo[i] % 2)]];
  }
  return f.join("");
}

// Colours of a corner cubie in the cyclic order of its home facelets
// (CORNER_FACELET[cubie] order), starting with its U/D colour.
function homeCornerColors(cubie: number): number[] {
  // Home facelet order per corner: [U/D face, next, next] in cyclic order.
  // The cubie's colours in that same cyclic order, starting at U/D.
  const faces: number[][] = [
    [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
    [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
  ];
  return faces[cubie];
}

// Colours of an edge cubie in the order of its home facelets
// (EDGE_FACELET[cubie] order): primary facelet first.
function homeEdgeColors(cubie: number): number[] {
  const faces: number[][] = [
    [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
    [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
  ];
  return faces[cubie];
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

// n choose k, small values only.
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Corner orientation coordinate: sum co[i] * 3^i for i = 0..6 (0..2186).
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}

function coFromTwist(t: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Edge orientation coordinate: sum eo[i] * 2^i for i = 0..10 (0..2047).
function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}

function eoFromFlip(f: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f % 2;
    f = (f / 2) | 0;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}

// Middle-slice coordinate: combination index of the 4 slots holding the
// slice edges (FR, FL, BL, BR = edge ids 8..11) among the 12 edge slots.
// Solved state: slots 8,9,10,11 -> 494.
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}

// Decode a slice coordinate back to the 4 sorted slot positions.
function slicePositions(idx: number): number[] {
  const pos = new Array<number>(4);
  let rest = idx;
  for (let k = 4; k >= 1; k--) {
    // Largest p with cnk(p, k) <= rest.
    let p = k - 1;
    while (cnk(p + 1, k) <= rest) p++;
    pos[k - 1] = p;
    rest -= cnk(p, k);
  }
  return pos;
}

// Permutation index (Lehmer code) of an array holding a permutation of 0..n-1.
function permIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}

function permFromIndex(idx: number, n: number): number[] {
  const p = new Array<number>(n);
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = factorial(n - 1 - i);
    const q = (rest / f) | 0;
    rest -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n: number): number {
  return FACT[n];
}

// Corner permutation coordinate (0..40319).
function cpIndex(cp: number[]): number {
  return permIndex(cp);
}

// U/D-edge permutation coordinate (0..40319): the order of the 8 UD edges
// (ids 0..7) in slots 0..7. Only meaningful inside phase 2, where the slice
// edges stay in the slice.
function ep8Index(ep: number[]): number {
  return permIndex(ep.slice(0, 8));
}

// Slice-edge permutation coordinate (0..23): the order of the 4 slice
// edges (ids 8..11) in slots 8..11, shifted to 0..3.
function spIndex(ep: number[]): number {
  return permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

// ---------------------------------------------------------------------------
// Move tables (built at startup from the cubie move cubes)
// ---------------------------------------------------------------------------

// 18 moves: move = face * 3 + power - 1 (power 1, 2, 3 = quarter, half, prime).
// Phase-2 moves (10): U, U', U2, D, D', D2, R2, L2, F2, B2.
const P2_MOVES = [0, 2, 1, 9, 11, 10, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

let TWIST_MOVE: Int32Array;
let FLIP_MOVE: Int32Array;
let SLICE_MOVE: Int32Array;
let CP_MOVE_T: Int32Array; // [cp * 10 + phase2 move]
let EP8_MOVE_T: Int32Array;
let SP_MOVE_T: Int32Array;

export function buildMoveTables(): void {
  TWIST_MOVE = new Int32Array(2187 * 18);
  FLIP_MOVE = new Int32Array(2048 * 18);
  SLICE_MOVE = new Int32Array(495 * 18);
  CP_MOVE_T = new Int32Array(40320 * 10);
  EP8_MOVE_T = new Int32Array(40320 * 10);
  SP_MOVE_T = new Int32Array(24 * 10);

  // Twist / flip / slice tables over all 18 moves.
  for (let t = 0; t < 2187; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const c2 = co.slice();
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      for (let k = 0; k < power; k++) {
        const nco = new Array<number>(8);
        for (let i = 0; i < 8; i++) nco[i] = (c2[CP_MOVE[face][i]] + CO_MOVE[face][i]) % 3;
        for (let i = 0; i < 8; i++) c2[i] = nco[i];
      }
      TWIST_MOVE[t * 18 + m] = twistOf(c2);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = eoFromFlip(f);
    for (let m = 0; m < 18; m++) {
      const e2 = eo.slice();
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      for (let k = 0; k < power; k++) {
        const neo = new Array<number>(12);
        for (let i = 0; i < 12; i++) neo[i] = (e2[EP_MOVE[face][i]] + EO_MOVE[face][i]) % 2;
        for (let i = 0; i < 12; i++) e2[i] = neo[i];
      }
      FLIP_MOVE[f * 18 + m] = flipOf(e2);
    }
  }
  for (let s = 0; s < 495; s++) {
    // Representative edge permutation for this slice coordinate: slice
    // edges (8..11) at the decoded positions, UD edges (0..7) elsewhere.
    const pos = slicePositions(s);
    const posSet = new Set(pos);
    const ep = new Array<number>(12);
    let ud = 0;
    let sl = 8;
    for (let i = 0; i < 12; i++) {
      if (posSet.has(i)) ep[i] = sl++;
      else ep[i] = ud++;
    }
    for (let m = 0; m < 18; m++) {
      const e2 = ep.slice();
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      for (let k = 0; k < power; k++) {
        const nep = new Array<number>(12);
        for (let i = 0; i < 12; i++) nep[i] = e2[EP_MOVE[face][i]];
        for (let i = 0; i < 12; i++) e2[i] = nep[i];
      }
      SLICE_MOVE[s * 18 + m] = sliceOf(e2);
    }
  }

  // Phase-2 tables over the 10 subgroup moves.
  for (let c = 0; c < 40320; c++) {
    const cp = permFromIndex(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      const c2 = cp.slice();
      for (let k = 0; k < power; k++) {
        const ncp = new Array<number>(8);
        for (let i = 0; i < 8; i++) ncp[i] = c2[CP_MOVE[face][i]];
        for (let i = 0; i < 8; i++) c2[i] = ncp[i];
      }
      CP_MOVE_T[c * 10 + mi] = permIndex(c2);
    }
  }
  for (let e = 0; e < 40320; e++) {
    // Representative full edge permutation: the 8 UD edges in slots 0..7
    // in this order, slice edges 8..11 in their home slots. A phase-2
    // move keeps the two sets apart, but a quarter turn of R/L/F/B does
    // not, so the move must be applied to the full 12 edges first.
    const epFull = permFromIndex(e, 8).concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      const e2 = epFull.slice();
      for (let k = 0; k < power; k++) {
        const nep = new Array<number>(12);
        for (let i = 0; i < 12; i++) nep[i] = e2[EP_MOVE[face][i]];
        for (let i = 0; i < 12; i++) e2[i] = nep[i];
      }
      EP8_MOVE_T[e * 10 + mi] = permIndex(e2.slice(0, 8));
    }
  }
  for (let s = 0; s < 24; s++) {
    const epFull = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(s, 4).map((v) => v + 8));
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0;
      const power = (m % 3) + 1;
      const s2 = epFull.slice();
      for (let k = 0; k < power; k++) {
        const nsp = new Array<number>(12);
        for (let i = 0; i < 12; i++) nsp[i] = s2[EP_MOVE[face][i]];
        for (let i = 0; i < 12; i++) s2[i] = nsp[i];
      }
      SP_MOVE_T[s * 10 + mi] = permIndex(s2.slice(8, 12).map((v) => v - 8));
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables (breadth-first search from the goal, built at startup)
// ---------------------------------------------------------------------------

let PRUNE_TF: Uint8Array; // twist * 2048 + flip
let PRUNE_FS: Uint8Array; // flip * 495 + slice
let PRUNE_TS: Uint8Array; // twist * 495 + slice
let PRUNE_CP_SP: Uint8Array; // cp * 24 + sp
let PRUNE_EP_SP: Uint8Array; // ep8 * 24 + sp

// BFS over a pair of coordinates. moveA/moveB are flat tables
// [coord * nMoves + move]; sizeA/sizeB are the coordinate ranges.
// The search starts at `start` (the goal state's index in the pair:
// 0 for most pairs, but the slice coordinate's solved value is 494,
// not 0, so the (flip, slice) and (twist, slice) tables start at 494).
function buildPrunePair(
  sizeA: number,
  sizeB: number,
  moveA: Int32Array,
  moveB: Int32Array,
  nMoves: number,
  start: number = 0,
): Uint8Array {
  const total = sizeA * sizeB;
  const table = new Uint8Array(total);
  table.fill(255);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const state = queue[head++];
    const depth = table[state];
    const a = (state / sizeB) | 0;
    const b = state % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const na = moveA[baseA + m];
      const nb = moveB[baseB + m];
      const ns = na * sizeB + nb;
      if (table[ns] === 255) {
        table[ns] = depth + 1;
        queue[tail++] = ns;
      }
    }
  }
  return table;
}

export function buildPruningTables(): void {
  const goalSlice = sliceOf(solvedCubie().ep);
  PRUNE_TF = buildPrunePair(2187, 2048, TWIST_MOVE, FLIP_MOVE, 18);
  PRUNE_FS = buildPrunePair(2048, 495, FLIP_MOVE, SLICE_MOVE, 18, goalSlice);
  PRUNE_TS = buildPrunePair(2187, 495, TWIST_MOVE, SLICE_MOVE, 18, goalSlice);
  PRUNE_CP_SP = buildPrunePair(40320, 24, CP_MOVE_T, SP_MOVE_T, 10);
  PRUNE_EP_SP = buildPrunePair(40320, 24, EP8_MOVE_T, SP_MOVE_T, 10);
}

// Debug helper: count phase-1 solutions at each depth, and nodes used.
export function debugPhase1(cube: Cubie): { h1: number; perDepth: { d1: number; solutions: number; nodes: number }[] } {
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const h1 = Math.max(
    PRUNE_TF[twist * 2048 + flip],
    PRUNE_FS[flip * 495 + slice],
    PRUNE_TS[twist * 495 + slice],
  );
  const perDepth: { d1: number; solutions: number; nodes: number }[] = [];
  for (let d1 = h1; d1 <= 12; d1++) {
    const ctx: SearchCtx = { nodes: 0, budget: 200000000, aborted: false };
    let count = 0;
    const path: number[] = [];
    phase1Search(twist, flip, slice, 0, d1, -1, path, ctx, () => {
      count++;
    });
    perDepth.push({ d1, solutions: count, nodes: ctx.nodes });
  }
  return { h1, perDepth };
}

// Debug helper: pruning-table statistics (max depth, unvisited count).
export function pruningStats(): { name: string; max: number; unvisited: number; size: number }[] {
  const stats = (name: string, t: Uint8Array): { name: string; max: number; unvisited: number; size: number } => {
    let max = 0;
    let unvisited = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === 255) unvisited++;
      else if (t[i] > max) max = t[i];
    }
    return { name, max, unvisited, size: t.length };
  };
  return [
    stats("twistFlip", PRUNE_TF),
    stats("flipSlice", PRUNE_FS),
    stats("twistSlice", PRUNE_TS),
    stats("cpSp", PRUNE_CP_SP),
    stats("epSp", PRUNE_EP_SP),
  ];
}

// Debug helper: phase-1 heuristic of a cube.
export function phase1Heuristic(cube: Cubie): { twist: number; flip: number; slice: number; h: number } {
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const h = Math.max(
    PRUNE_TF[twist * 2048 + flip],
    PRUNE_FS[flip * 495 + slice],
    PRUNE_TS[twist * 495 + slice],
  );
  return { twist, flip, slice, h };
}

// Goal coordinates of the solved cube.
let GOAL_SLICE = 494;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// After face f, the next move may not be on f itself, and may not be on
// the opposite face in one direction (D after U, L after R, B after F):
// U and D commute, so every "U D" has an equal "D U"; forbidding one
// direction keeps every reachable state while cutting the branching.
// Faces with -1 allow the opposite face after them.
const OPP_AFTER = [3, 4, 5, -1, -1, -1];

type SearchCtx = { nodes: number; budget: number; aborted: boolean };

function moveName(move: number): string {
  const face = (move / 3) | 0;
  const power = move % 3;
  return FACE_LETTERS[face] + (power === 0 ? "" : power === 1 ? "2" : "'");
}

// Phase-1 depth-first search. Enumerates every move sequence of exactly
// maxDepth turns that reaches the phase-1 goal (twist 0, flip 0, slice at
// its solved value), calling onSolution with each one. The heuristic is
// the max of the three pairwise pruning tables, an exact lower bound.
function phase1Search(
  twist: number,
  flip: number,
  slice: number,
  depth: number,
  maxDepth: number,
  prevFace: number,
  path: number[],
  ctx: SearchCtx,
  onSolution: (sol: number[]) => void,
): void {
  if (ctx.aborted) return;
  ctx.nodes++;
  if (ctx.nodes >= ctx.budget) {
    ctx.aborted = true;
    return;
  }
  const h = Math.max(
    PRUNE_TF[twist * 2048 + flip],
    PRUNE_FS[flip * 495 + slice],
    PRUNE_TS[twist * 495 + slice],
  );
  if (depth + h > maxDepth) return;
  if (depth === maxDepth) {
    if (twist === 0 && flip === 0 && slice === GOAL_SLICE) onSolution(path.slice());
    return;
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP_AFTER[prevFace] === f) continue;
    path.push(m);
    phase1Search(
      TWIST_MOVE[twist * 18 + m],
      FLIP_MOVE[flip * 18 + m],
      SLICE_MOVE[slice * 18 + m],
      depth + 1,
      maxDepth,
      f,
      path,
      ctx,
      onSolution,
    );
    path.pop();
    if (ctx.aborted) return;
  }
}

// Phase-2 depth-first search for the shortest completion inside the
// subgroup (only U, D, R2, L2, F2, B2). Returns the list of phase-2 move
// indices (into P2_MOVES), or null when no completion fits maxDepth.
function phase2Search(
  cp: number,
  ep: number,
  sp: number,
  depth: number,
  maxDepth: number,
  prevFace: number,
  path: number[],
  ctx: SearchCtx,
): boolean {
  if (ctx.aborted) return false;
  ctx.nodes++;
  if (ctx.nodes >= ctx.budget) {
    ctx.aborted = true;
    return false;
  }
  const h = Math.max(PRUNE_CP_SP[cp * 24 + sp], PRUNE_EP_SP[ep * 24 + sp]);
  if (depth + h > maxDepth) return false;
  if (h === 0) return true;
  if (depth === maxDepth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const f = P2_FACE[mi];
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP_AFTER[prevFace] === f) continue;
    path.push(mi);
    if (
      phase2Search(
        CP_MOVE_T[cp * 10 + mi],
        EP8_MOVE_T[ep * 10 + mi],
        SP_MOVE_T[sp * 10 + mi],
        depth + 1,
        maxDepth,
        f,
        path,
        ctx,
      )
    ) {
      return true;
    }
    path.pop();
    if (ctx.aborted) return false;
  }
  return false;
}

// Shortest phase-2 completion for the given coordinates, capped at
// maxDepth, or null. Tries increasing depths, so the first hit is shortest.
function phase2Solve(cp: number, ep: number, sp: number, maxDepth: number, ctx: SearchCtx): number[] | null {
  const h2 = Math.max(PRUNE_CP_SP[cp * 24 + sp], PRUNE_EP_SP[ep * 24 + sp]);
  if (h2 > maxDepth) return null;
  for (let lim = h2; lim <= maxDepth; lim++) {
    const path: number[] = [];
    if (phase2Search(cp, ep, sp, 0, lim, -1, path, ctx)) return path;
    if (ctx.aborted) return null;
  }
  return null;
}

// Node budget per cube. The search counts every visited node in both
// phases and stops at this count, so runtimes stay bounded and outputs
// stay identical between executions. A single attempt uses this budget
// per pass; a cube that finds nothing is retried once with 8x.
const NODE_BUDGET = 8000000;

// Solve one cube. Returns the move list (18-move indices), or null when
// the budget ran out before any solution was found.
export function solveCube(cube: Cubie, budget: number = NODE_BUDGET): number[] | null {
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const cpI = cpIndex(cube.cp);
  const epI = ep8Index(cube.ep);
  const spI = spIndex(cube.ep);
  if (twist === 0 && flip === 0 && slice === GOAL_SLICE && cpI === 0 && epI === 0 && spI === 0) {
    return [];
  }
  const h1 = Math.max(
    PRUNE_TF[twist * 2048 + flip],
    PRUNE_FS[flip * 495 + slice],
    PRUNE_TS[twist * 495 + slice],
  );
  // First attempt at the given budget; a hard cube that finds nothing
  // gets one retry at 4x, so a valid cube is essentially never left
  // unsolved for lack of nodes.
  for (let attempt = 0; attempt < 2; attempt++) {
    const best = searchPasses(cube, twist, flip, slice, h1, attempt === 0 ? budget : budget * 4);
    if (best) return best;
  }
  return null;
}

// The two passes over phase-1 depths. Pass 0 caps the total length at
// 24 moves, pass 1 (only when pass 0 found nothing) at 30. Each pass
// gets a fresh node budget, so a long first pass cannot starve the
// second.
function searchPasses(
  cube: Cubie,
  twist: number,
  flip: number,
  slice: number,
  h1: number,
  budget: number,
): number[] | null {
  let best: number[] | null = null;
  let bestLen = Infinity;
  for (let pass = 0; pass < 2 && !best; pass++) {
    const totalCap = pass === 0 ? 24 : 30;
    const ctx: SearchCtx = { nodes: 0, budget, aborted: false };
    for (let d1 = h1; d1 <= 12; d1++) {
      const path: number[] = [];
      phase1Search(twist, flip, slice, 0, d1, -1, path, ctx, (sol1) => {
        if (ctx.aborted) return;
        const c2 = applyMovesToCubie(cube, sol1);
        const cp2 = cpIndex(c2.cp);
        const ep2 = ep8Index(c2.ep);
        const sp2 = spIndex(c2.ep);
        const h2 = Math.max(PRUNE_CP_SP[cp2 * 24 + sp2], PRUNE_EP_SP[ep2 * 24 + sp2]);
        const cap2 = Math.min(18, (bestLen === Infinity ? totalCap : bestLen - 1) - d1);
        if (h2 > cap2) return;
        const sol2 = phase2Solve(cp2, ep2, sp2, cap2, ctx);
        if (sol2) {
          const total = d1 + sol2.length;
          if (total < bestLen) {
            bestLen = total;
            best = sol1.concat(sol2.map((mi) => P2_MOVES[mi]));
          }
        }
      });
      if (ctx.aborted) break;
      if (best && d1 + 1 >= bestLen) break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Program entry point
// ---------------------------------------------------------------------------

function main(): void {
  buildMoveTables();
  buildPruningTables();
  GOAL_SLICE = sliceOf(solvedCubie().ep);
  const inputDir = "/input";
  const outputDir = "/output";
  const ids = fs
    .readdirSync(inputDir)
    .filter((d) => /^i\d+$/.test(d))
    .sort();
  for (const id of ids) {
    let moves = "U";
    try {
      const cubeText = fs.readFileSync(path.join(inputDir, id, "cube.txt"), "utf8");
      const cube = faceletsToCubie(cubeText);
      const sol = solveCube(cube);
      if (sol) moves = sol.map(moveName).join(" ");
    } catch {
      // Unparseable or invalid cube: still answer in the stated format.
      moves = "U";
    }
    const outDir = path.join(outputDir, id);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "solution.txt"), moves + "\n");
  }
}

// Run main() only when executed directly (node /bot/main.ts); importing
// this file for tests does not run it.
const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryPath && fileURLToPath(import.meta.url) === entryPath) {
  main();
}
