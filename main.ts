// A compact, deterministic two-phase (Kociemba-style) cubie solver.
// Phase 1 searches IDA* over twist, flip and slice-set coordinates into the
// <U,D,R2,L2,F2,B2> subgroup; phase 2 searches IDA* over corner permutation,
// UD-edge permutation and slice-edge permutation. All tables are generated
// from the cubie move definitions at startup; no table is copied from a
// third-party solver. Every emitted solution is replayed on the cubie state.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six basic quarter turns of the competition's cubie model, U R F D L B.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

interface State {
  cp: Uint8Array;
  co: Uint8Array;
  ep: Uint8Array;
  eo: Uint8Array;
}

function solvedState(): State {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

function copyState(s: State): State {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

function isSolved(s: State): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

function fromFacelets(text: string): State | null {
  if (!/^[URFDLB]{54}$/.test(text)) return null;
  for (let i = 0; i < 6; i++) if (text[9 * i + 4] !== FACES[i]) return null;
  const s = solvedState();
  const seenC = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && text[CORNER_FACELET[i][ori]] !== 'U' && text[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = text[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = text[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CORNER_COLOR[k][0] === text[CORNER_FACELET[i][ori]] && CORNER_COLOR[k][1] === col1 && CORNER_COLOR[k][2] === col2) { j = k; break; }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = 1;
    s.cp[i] = j;
    s.co[i] = ori;
  }
  const seenE = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const a = text[EDGE_FACELET[i][0]];
    const b = text[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; o = 0; break; }
      if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = 1;
    s.ep[i] = j;
    s.eo[i] = o;
  }
  return isSolved(s) || faceletsOf(s) === text ? s : null;
}

function faceletsOf(s: State): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

// MOVE_*[m] gives the cubie result of applying move m to the solved cube;
// s'[to] = s[from] with from = MOVE_*(m)[to], plus the orientation delta.
const MOVE_CP = new Uint8Array(18 * 8);
const MOVE_CO = new Uint8Array(18 * 8);
const MOVE_EP = new Uint8Array(18 * 12);
const MOVE_EO = new Uint8Array(18 * 12);
for (let face = 0; face < 6; face++) {
  let state = solvedState();
  for (let power = 0; power < 3; power++) {
    const cp = new Uint8Array(8);
    const co = new Uint8Array(8);
    const ep = new Uint8Array(12);
    const eo = new Uint8Array(12);
    for (let to = 0; to < 8; to++) {
      const from = BASIC_CP[face][to];
      cp[to] = state.cp[from];
      co[to] = (state.co[from] + BASIC_CO[face][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = BASIC_EP[face][to];
      ep[to] = state.ep[from];
      eo[to] = (state.eo[from] + BASIC_EO[face][to]) % 2;
    }
    state = { cp, co, ep, eo };
    const m = face * 3 + power;
    MOVE_CP.set(cp, m * 8);
    MOVE_CO.set(co, m * 8);
    MOVE_EP.set(ep, m * 12);
    MOVE_EO.set(eo, m * 12);
  }
}

function applyMove(s: State, m: number): void {
  const ncp = new Uint8Array(8);
  const nco = new Uint8Array(8);
  const nep = new Uint8Array(12);
  const neo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) {
    const from = MOVE_CP[m * 8 + to];
    ncp[to] = s.cp[from];
    nco[to] = (s.co[from] + MOVE_CO[m * 8 + to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = MOVE_EP[m * 12 + to];
    nep[to] = s.ep[from];
    neo[to] = (s.eo[from] + MOVE_EO[m * 12 + to]) % 2;
  }
  s.cp = ncp;
  s.co = nco;
  s.ep = nep;
  s.eo = neo;
}

const INVERSE_MOVE = new Uint8Array(18);
for (let m = 0; m < 18; m++) INVERSE_MOVE[m] = ((m / 3) | 0) * 3 + (2 - (m % 3));
const MOVE_NAME = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function encodePerm(p: Uint8Array, n: number): number {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7].slice(0, n);
  let rank = 0;
  for (let i = 0; i < n; i++) {
    const digit = avail.indexOf(p[i]);
    rank += digit * FACT[n - 1 - i];
    avail.splice(digit, 1);
  }
  return rank;
}

function decodePerm(rank: number, n: number, out: Uint8Array): void {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7].slice(0, n);
  let x = rank;
  for (let i = 0; i < n; i++) {
    const base = FACT[n - 1 - i];
    const digit = (x / base) | 0;
    x -= digit * base;
    out[i] = avail[digit];
    avail.splice(digit, 1);
  }
}

function encodeTwist(co: Uint8Array): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}

function decodeTwist(idx: number, out: Uint8Array): void {
  let x = idx;
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    out[i] = x % 3;
    x = (x / 3) | 0;
    sum += out[i];
  }
  out[7] = (3 - (sum % 3)) % 3;
}

function encodeFlip(eo: Uint8Array): number {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}

function decodeFlip(idx: number, out: Uint8Array): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    out[i] = idx & 1;
    idx >>= 1;
    sum += out[i];
  }
  out[11] = sum & 1;
}

const SLICE_SUBSETS: number[][] = [[8, 9, 10, 11]];
for (let a = 0; a < 9; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 11; c++) for (let d = c + 1; d < 12; d++) SLICE_SUBSETS.push([a, b, c, d]);
const MASK_TO_SLICE = new Int16Array(4096).fill(-1);
for (let r = 0; r < SLICE_SUBSETS.length; r++) {
  let mask = 0;
  for (const p of SLICE_SUBSETS[r]) mask |= 1 << p;
  MASK_TO_SLICE[mask] = r;
}
const SLICE_SOLVED = MASK_TO_SLICE[(1 << 8) | (1 << 9) | (1 << 10) | (1 << 11)];
const TWIST_COUNT = 2187;
const FLIP_COUNT = 2048;
const SLICE_COUNT = SLICE_SUBSETS.length;
const PERM8_COUNT = FACT[8];
const PERM4_COUNT = FACT[4];

// Phase 1 coordinate move tables; slots are all 18 moves in their natural order.
const twistMove = new Uint16Array(TWIST_COUNT * 18);
const flipMove = new Uint16Array(FLIP_COUNT * 18);
const sliceMove = new Uint16Array(SLICE_COUNT * 18);
const coordCo = new Uint8Array(8);
const coordEo = new Uint8Array(12);
const coordPerm = new Uint8Array(8);
for (let idx = 0; idx < TWIST_COUNT; idx++) {
  decodeTwist(idx, coordCo);
  for (let m = 0; m < 18; m++) {
    let sum = 0;
    for (let to = 0; to < 8; to++) sum += (coordCo[MOVE_CP[m * 8 + to]] + MOVE_CO[m * 8 + to]) % 3;
    twistMove[idx * 18 + m] = encodeTwistFromDigits(coordCo, MOVE_CP, MOVE_CO, m, sum);
  }
}
for (let idx = 0; idx < FLIP_COUNT; idx++) {
  decodeFlip(idx, coordEo);
  for (let m = 0; m < 18; m++) {
    let sum = 0;
    for (let to = 0; to < 12; to++) sum += (coordEo[MOVE_EP[m * 12 + to]] + MOVE_EO[m * 12 + to]) & 1;
    flipMove[idx * 18 + m] = encodeFlipFromDigits(coordEo, MOVE_EP, MOVE_EO, m, sum);
  }
}
for (let idx = 0; idx < SLICE_COUNT; idx++) {
  let mask = 0;
  for (const p of SLICE_SUBSETS[idx]) mask |= 1 << p;
  for (let m = 0; m < 18; m++) {
    let nextMask = 0;
    for (let to = 0; to < 12; to++) if (mask & (1 << MOVE_EP[m * 12 + to])) nextMask |= 1 << to;
    sliceMove[idx * 18 + m] = MASK_TO_SLICE[nextMask];
  }
}

function encodeTwistFromDigits(co: Uint8Array, cpTable: Uint8Array, coTable: Uint8Array, m: number, _sum: number): number {
  let idx = 0;
  for (let to = 0; to < 7; to++) {
    const v = (co[cpTable[m * 8 + to]] + coTable[m * 8 + to]) % 3;
    idx = idx * 3 + v;
  }
  return idx;
}

function encodeFlipFromDigits(eo: Uint8Array, epTable: Uint8Array, eoTable: Uint8Array, m: number, _sum: number): number {
  let idx = 0;
  for (let to = 0; to < 11; to++) idx = idx * 2 + ((eo[epTable[m * 12 + to]] + eoTable[m * 12 + to]) & 1);
  return idx;
}

// Phase 2 is restricted to U, U2, U', D, D2, D', R2, F2, L2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const P2_COUNT = P2_MOVES.length;
const cornerPermMove = new Uint16Array(PERM8_COUNT * P2_COUNT);
const udEdgePermMove = new Uint16Array(PERM8_COUNT * P2_COUNT);
const slicePermMove = new Uint8Array(PERM4_COUNT * P2_COUNT);
const perm4 = new Uint8Array(4);
for (let idx = 0; idx < PERM8_COUNT; idx++) {
  decodePerm(idx, 8, coordPerm);
  for (let slot = 0; slot < P2_COUNT; slot++) {
    const m = P2_MOVES[slot];
    const next = new Uint8Array(8);
    for (let to = 0; to < 8; to++) next[to] = coordPerm[MOVE_CP[m * 8 + to]];
    cornerPermMove[idx * P2_COUNT + slot] = encodePerm(next, 8);
    for (let to = 0; to < 8; to++) next[to] = coordPerm[MOVE_EP[m * 12 + to]];
    udEdgePermMove[idx * P2_COUNT + slot] = encodePerm(next, 8);
  }
}
for (let idx = 0; idx < PERM4_COUNT; idx++) {
  decodePerm(idx, 4, perm4);
  for (let slot = 0; slot < P2_COUNT; slot++) {
    const m = P2_MOVES[slot];
    const next = new Uint8Array(4);
    for (let to = 0; to < 4; to++) next[to] = perm4[MOVE_EP[m * 12 + 8 + to] - 8];
    slicePermMove[idx * P2_COUNT + slot] = encodePerm(next, 4);
  }
}

function buildPrune(sizeA: number, sizeB: number, moveA: Uint16Array, moveB: Uint16Array | Uint8Array, stride: number, rootB: number): Uint8Array {
  const total = sizeA * sizeB;
  const dist = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const root = rootB;
  dist[root] = 0;
  queue[tail++] = root;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / sizeB) | 0;
    const b = idx - a * sizeB;
    const nextDepth = dist[idx] + 1;
    for (let slot = 0; slot < stride; slot++) {
      const next = moveA[a * stride + slot] * sizeB + moveB[b * stride + slot];
      if (dist[next] === 255) {
        dist[next] = nextDepth;
        queue[tail++] = next;
      }
    }
  }
  return dist;
}

const pruneTwistSlice = buildPrune(TWIST_COUNT, SLICE_COUNT, twistMove, sliceMove, 18, SLICE_SOLVED);
const pruneFlipSlice = buildPrune(FLIP_COUNT, SLICE_COUNT, flipMove, sliceMove, 18, SLICE_SOLVED);
const pruneCornerSlice = buildPrune(PERM8_COUNT, PERM4_COUNT, cornerPermMove, slicePermMove, P2_COUNT, 0);
const pruneEdgeSlice = buildPrune(PERM8_COUNT, PERM4_COUNT, udEdgePermMove, slicePermMove, P2_COUNT, 0);

function phase1Heuristic(tw: number, fl: number, sl: number): number {
  const a = pruneTwistSlice[tw * SLICE_COUNT + sl];
  const b = pruneFlipSlice[fl * SLICE_COUNT + sl];
  return a > b ? a : b;
}

function phase2Heuristic(cp: number, ep: number, sp: number): number {
  const a = pruneCornerSlice[cp * PERM4_COUNT + sp];
  const b = pruneEdgeSlice[ep * PERM4_COUNT + sp];
  return a > b ? a : b;
}

const ORIGINAL = { state: solvedState() };
let nodeBudget = 0;
let nodesUsed = 0;
let outMoves: number[] = [];
let phase2Cap = 0;

function dfs2(cp: number, ep: number, sp: number, depth: number, lastFace: number, path: number[]): boolean {
  nodesUsed++;
  const h = phase2Heuristic(cp, ep, sp);
  if (h > depth) return false;
  if (depth === 0) return cp === 0 && ep === 0 && sp === 0;
  for (let slot = 0; slot < P2_COUNT; slot++) {
    const m = P2_MOVES[slot];
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    path.push(m);
    if (dfs2(cornerPermMove[cp * P2_COUNT + slot], udEdgePermMove[ep * P2_COUNT + slot], slicePermMove[sp * P2_COUNT + slot], depth - 1, face, path)) return true;
    path.pop();
  }
  return false;
}

function dfs1(tw: number, fl: number, sl: number, depth: number, lastFace: number, path: number[]): boolean {
  nodesUsed++;
  if (nodesUsed > nodeBudget) return false;
  const h = phase1Heuristic(tw, fl, sl);
  if (h > depth) return false;
  if (depth === 0) {
    if (tw !== 0 || fl !== 0 || sl !== SLICE_SOLVED) return false;
    const state = copyState(ORIGINAL.state);
    for (const m of path) applyMove(state, m);
    const decoded = new Uint8Array(8);
    decodePermFromStateCp(state, decoded);
    const cp = encodePerm(decoded, 8);
    const udPerm = new Uint8Array(8);
    for (let to = 0; to < 8; to++) udPerm[to] = state.ep[to];
    const ep = encodePerm(udPerm, 8);
    const slicePerm = new Uint8Array(4);
    for (let to = 0; to < 4; to++) slicePerm[to] = state.ep[8 + to] - 8;
    const sp = encodePerm(slicePerm, 4);
    const path2: number[] = [];
    for (let d2 = phase2Heuristic(cp, ep, sp); d2 <= phase2Cap; d2++) {
      if (dfs2(cp, ep, sp, d2, -1, path2)) {
        outMoves = path.concat(path2);
        return true;
      }
      if (nodesUsed > nodeBudget) return false;
    }
    return false;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    path.push(m);
    if (dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth - 1, face, path)) return true;
    path.pop();
    if (nodesUsed > nodeBudget) return false;
  }
  return false;
}

function decodePermFromStateCp(s: State, out: Uint8Array): void {
  for (let i = 0; i < 8; i++) out[i] = s.cp[i];
}

function solve(state: State, budget: number): number[] | null {
  ORIGINAL.state = state;
  const tw = encodeTwist(state.co);
  const fl = encodeFlip(state.eo);
  let mask = 0;
  for (let i = 0; i < 12; i++) if (state.ep[i] >= 8) mask |= 1 << i;
  const sl = MASK_TO_SLICE[mask];
  if (sl < 0) return null;
  const h1 = phase1Heuristic(tw, fl, sl);
  let best: number[] | null = null;
  for (let depth1 = h1; depth1 <= 12; depth1++) {
    for (let d2 = 0; d2 <= 12; d2++) {
      if (best !== null && depth1 + d2 >= best.length) continue;
      nodesUsed = 0;
      nodeBudget = budget;
      phase2Cap = d2;
      outMoves = [];
      if (!dfs1(tw, fl, sl, depth1, -1, [])) continue;
      const check = copyState(state);
      for (const m of outMoves) applyMove(check, m);
      if (isSolved(check) && (best === null || outMoves.length < best.length)) best = outMoves.slice();
    }
  }
  return best;
}

function selfTest(): void {
  const state = solvedState();
  for (let m = 0; m < 18; m++) {
    const check = copyState(state);
    applyMove(check, m);
    applyMove(check, INVERSE_MOVE[m]);
    if (!isSolved(check)) throw new Error(`inverse check failed for move ${MOVE_NAME(m)}`);
  }
  const twist = new Uint8Array(8);
  const flip = new Uint8Array(12);
  for (let idx = 0; idx < TWIST_COUNT; idx++) {
    decodeTwist(idx, twist);
    for (let m = 0; m < 18; m++) {
      const next = new Uint8Array(8);
      for (let to = 0; to < 8; to++) next[to] = (twist[MOVE_CP[m * 8 + to]] + MOVE_CO[m * 8 + to]) % 3;
      if (twistMove[idx * 18 + m] !== encodeTwist(next)) throw new Error('twist move table mismatch');
    }
  }
  for (let idx = 0; idx < FLIP_COUNT; idx++) {
    decodeFlip(idx, flip);
    for (let m = 0; m < 18; m++) {
      const next = new Uint8Array(12);
      for (let to = 0; to < 12; to++) next[to] = (flip[MOVE_EP[m * 12 + to]] + MOVE_EO[m * 12 + to]) & 1;
      if (flipMove[idx * 18 + m] !== encodeFlip(next)) throw new Error('flip move table mismatch');
    }
  }
  for (let idx = 0; idx < SLICE_COUNT; idx++) {
    let mask = 0;
    for (const p of SLICE_SUBSETS[idx]) mask |= 1 << p;
    for (let m = 0; m < 18; m++) {
      let nextMask = 0;
      for (let to = 0; to < 12; to++) if (mask & (1 << MOVE_EP[m * 12 + to])) nextMask |= 1 << to;
      if (sliceMove[idx * 18 + m] !== MASK_TO_SLICE[nextMask]) throw new Error('slice move table mismatch');
    }
  }
  for (let idx = 0; idx < PERM8_COUNT; idx += 7) {
    decodePerm(idx, 8, coordPerm);
    for (let slot = 0; slot < P2_COUNT; slot++) {
      const m = P2_MOVES[slot];
      const nextCp = new Uint8Array(8);
      const nextEp = new Uint8Array(8);
      for (let to = 0; to < 8; to++) {
        nextCp[to] = coordPerm[MOVE_CP[m * 8 + to]];
        nextEp[to] = coordPerm[MOVE_EP[m * 12 + to]];
      }
      if (cornerPermMove[idx * P2_COUNT + slot] !== encodePerm(nextCp, 8)) throw new Error('corner permutation move table mismatch');
      if (udEdgePermMove[idx * P2_COUNT + slot] !== encodePerm(nextEp, 8)) throw new Error('edge permutation move table mismatch');
    }
  }
  if (solve(solvedState(), 200000)?.length !== 0) throw new Error('solved cube self-test failed');
  for (let m = 0; m < 18; m++) {
    const scrambled = solvedState();
    applyMove(scrambled, m);
    const answer = solve(scrambled, 200000);
    if (answer === null || answer.length === 0 || answer.length > 1) throw new Error(`one-move self-test failed for ${MOVE_NAME(m)}`);
    const check = copyState(scrambled);
    for (const move of answer) applyMove(check, move);
    if (!isSolved(check)) throw new Error(`one-move replay failed for ${MOVE_NAME(m)}`);
  }
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
selfTest();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const state = fromFacelets(text);
  if (state === null) throw new Error(`${id}/cube.txt is not a legal cube`);
  const answer = solve(state, 1500000);
  if (answer === null) throw new Error(`${id}: no solution found within the node budget`);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), answer.map(MOVE_NAME).join(' ') + '\n');
}
