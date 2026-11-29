// Rubik's Cube solver: a from-scratch Kociemba two-phase solver, written by hand.
// Node 22 runs `node /bot/main.ts`. Pure JavaScript (no TypeScript-only syntax),
// no dependencies, no network, no clock reads, no randomness: every cutoff is a
// fixed node budget, so two executions write the same bytes.
//
// Contract (competition.yaml): a set holds 10 instances i001..i010; each
// instance's cube.txt (54 letters, Kociemba order U,R,F,D,L,B) sits under
// /input/<id>/ (or $MAKEFUN_INPUT_DIR); the program writes its answer as
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), moves separated by
// whitespace, each a face letter with optional 2 (half turn) or ' (counter
// quarter turn). One wall budget of 60 seconds covers the whole set.
//
// Scoring per cube: 200 + 800 * min(1, par/moves)^2 when solved, par being the
// scramble length less two; 0 when unsolved. A reward needs a score strictly
// above the house baseline (make.fun two-phase 1.0.0) on the scored set.

// ---------------------------------------------------------------------------
// Cube model (cubie form). Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7);
// edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). Faces U,R,F,D,L,B (0..5).
// A move is face*3+power: power 0 quarter, 1 half, 2 counter-quarter.
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// The six face quarter-turns as cubie permutations/orientations. This is the
// definition of the six turns (cubejs's Cube.moves): cp/co for corners, ep/eo
// for edges. `applyMove` composes with the same convention: the piece landing
// at position `to` comes from position m.cp[to] / m.ep[to].
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet indices: face f occupies 9*f .. 9*f+8, rows read as the face is seen
// from outside with U up for R, F, L and B, F at the bottom of U's picture and
// F at the top of D's. Corner/edge facelet tables (Kociemba's order).
const F = (face, n) => 9 * FACE_IDX[face] + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The 18 moves: index = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVES = []; // {cp, co, ep, eo}
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    const cp = [0, 1, 2, 3, 4, 5, 6, 7];
    const co = [0, 0, 0, 0, 0, 0, 0, 0];
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k <= power; k++) applyMoveToArrays(cp, co, ep, eo, BASIC[face]);
    MOVES.push({ cp, co, ep, eo });
  }
}
const MOVE_NAME = [];
for (let face = 0; face < 6; face++) {
  MOVE_NAME.push(FACES[face], FACES[face] + '2', FACES[face] + "'");
}
const OPPOSITE_FACE = [3, 4, 5, 0, 1, 2]; // U<->D, R<->L, F<->B
// The 10 phase-2 moves (quarter turns of U/D, half turns everywhere).
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function applyMoveToArrays(cp, co, ep, eo, m) {
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    ncp[to] = cp[from];
    nco[to] = (co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    nep[to] = ep[from];
    neo[to] = (eo[from] + m.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}

// A cube in cubie form. Stored as plain arrays so a search can copy cheaply.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyMove(c, m) { applyMoveToArrays(c.cp, c.co, c.ep, c.eo, MOVES[m]); return c; }
function applyPath(c, path) { for (let i = 0; i < path.length; i++) applyMove(c, path[i]); return c; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function invertCube(c) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}
function invertMove(m) {
  const face = (m / 3) | 0;
  const power = m % 3;
  return face * 3 + (power === 1 ? 1 : 2 - power);
}
function invertPath(path) {
  const out = new Array(path.length);
  for (let i = 0; i < path.length; i++) out[path.length - 1 - i] = invertMove(path[i]);
  return out;
}

// Parse a 54-letter facelet string into cubie form.
// Corner orientation = index of the facelet holding the corner's U/D colour.
// Edge orientation = 0 when the edge's primary colour (U/D for the eight
// U/D edges, F/B for the four middle edges) sits on the position's primary
// facelet, else 1. Both rules were checked against the move tables above
// (e.g. the R turn's corner twists and the F turn's edge flips).
function fromFacelet(s) {
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const colors = s[fl[0]] + s[fl[1]] + s[fl[2]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc.includes(colors[0]) && cc.includes(colors[1]) && cc.includes(colors[2])) { j = k; break; }
    }
    if (j < 0) throw new Error('bad corner at ' + i);
    c.cp[i] = j;
    const ud = CORNER_COLOR[j][0]; // 'U' or 'D'
    if (s[fl[0]] === ud) c.co[i] = 0;
    else if (s[fl[1]] === ud) c.co[i] = 1;
    else c.co[i] = 2;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const colors = s[fl[0]] + s[fl[1]];
    let j = -1;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec.includes(colors[0]) && ec.includes(colors[1])) { j = k; break; }
    }
    if (j < 0) throw new Error('bad edge at ' + i);
    c.ep[i] = j;
    const primary = EDGE_COLOR[j][0]; // U/D for UD edges, F/B for middle edges
    c.eo[i] = s[fl[0]] === primary ? 0 : 1;
  }
  return c;
}

// Cubie form back to a 54-letter facelet string (used by the self-check).
function toFacelet(c) {
  const out = new Array(54);
  // Centres never move: fill them first (the loops below only touch the
  // 48 corner/edge facelets).
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const cubie = c.cp[i];
    const ori = c.co[i];
    const cols = CORNER_COLOR[cubie];
    // The cubie's colours sit on the position's facelets rotated by ori:
    // ori 0 puts the U/D colour on facelet[0]; ori 1 on facelet[1]; ori 2
    // on facelet[2] (the inverse of fromFacelet's rule).
    for (let k = 0; k < 3; k++) out[CORNER_FACELET[i][k]] = cols[(k - ori + 3) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const cubie = c.ep[i];
    const cols = EDGE_COLOR[cubie];
    out[EDGE_FACELET[i][0]] = c.eo[i] === 0 ? cols[0] : cols[1];
    out[EDGE_FACELET[i][1]] = c.eo[i] === 0 ? cols[1] : cols[0];
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1 tracks corner twist (3^7), edge flip (2^11) and the
// UD-slice edge positions (C(12,4)); phase 2 tracks corner permutation (8!),
// the permutation of the eight U/D edges (8!) and the permutation of the four
// slice edges (4!). Every table below is derived from the move definitions
// above, not copied from anywhere.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// Lehmer rank of a permutation of 0..n-1 (0 = identity).
function permRank(p) {
  const n = p.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(rank, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank -= idx * f;
    out[i] = avail.splice(idx, 1)[0];
  }
  return out;
}
// Colex rank of the 4-subset {a0<a1<a2<a3} of 0..11: C(a0,1)+C(a1,2)+C(a2,3)+C(a3,4).
function sliceRankOfPositions(pos) {
  return binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
}
function sliceUnrank(rank) {
  const pos = [0, 0, 0, 0];
  let r = rank;
  for (let k = 4; k >= 1; k--) {
    let a = k - 1;
    while (binom(a + 1, k) <= r) a++;
    pos[k - 1] = a;
    r -= binom(a, k);
  }
  return pos;
}

function twistCoord(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t) {
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipCoord(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f) {
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = s % 2;
  return eo;
}
// Rank of the slice-edge positions in an edge permutation.
function sliceCoord(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return sliceRankOfPositions(pos);
}
function sliceToEp(s) {
  const pos = sliceUnrank(s);
  const ep = new Array(12).fill(-1);
  for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + k;
  let u = 0;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = u++;
  return ep;
}
function cornPermCoord(cp) { return permRank(cp); }
function edge8Coord(ep) { return permRank(ep.slice(0, 8)); }
function slicePermCoord(ep) { return permRank(ep.slice(8, 12).map((v) => v - 8)); }

// Move tables: next coordinate after a move, as flat Uint16Arrays indexed
// [coord * nMoves + moveIndex].
function buildMoveTables() {
  const t = {};
  t.twistM = new Uint16Array(2187 * 18);
  t.flipM = new Uint16Array(2048 * 18);
  t.sliceM = new Uint16Array(495 * 18);
  t.cornM = new Uint16Array(40320 * 10);
  t.edgeM = new Uint16Array(40320 * 10);
  t.slicePermM = new Uint16Array(24 * 10);
  const idCp = [0, 1, 2, 3, 4, 5, 6, 7];
  const idEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const z8 = [0, 0, 0, 0, 0, 0, 0, 0];
  const z12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let v = 0; v < 2187; v++) {
    const co = twistToCo(v);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), nco = co.slice(), ep = idEp.slice(), eo = z12.slice();
      applyMoveToArrays(cp, nco, ep, eo, MOVES[m]);
      t.twistM[v * 18 + m] = twistCoord(nco);
    }
  }
  for (let v = 0; v < 2048; v++) {
    const eo = flipToEo(v);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), co = z8.slice(), ep = idEp.slice(), neo = eo.slice();
      applyMoveToArrays(cp, co, ep, neo, MOVES[m]);
      t.flipM[v * 18 + m] = flipCoord(neo);
    }
  }
  for (let v = 0; v < 495; v++) {
    const ep = sliceToEp(v);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), co = z8.slice(), nep = ep.slice(), eo = z12.slice();
      applyMoveToArrays(cp, co, nep, eo, MOVES[m]);
      t.sliceM[v * 18 + m] = sliceCoord(nep);
    }
  }
  const tmp = new Array(8);
  for (let v = 0; v < 40320; v++) {
    permUnrank(v, 8, tmp);
    const cp = tmp.slice();
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const ncp = cp.slice(), co = z8.slice(), ep = idEp.slice(), eo = z12.slice();
      applyMoveToArrays(ncp, co, ep, eo, MOVES[m]);
      t.cornM[v * 10 + k] = permRank(ncp);
    }
  }
  for (let v = 0; v < 40320; v++) {
    permUnrank(v, 8, tmp);
    const ep = tmp.concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const cp = idCp.slice(), co = z8.slice(), nep = ep.slice(), eo = z12.slice();
      applyMoveToArrays(cp, co, nep, eo, MOVES[m]);
      t.edgeM[v * 10 + k] = permRank(nep.slice(0, 8));
    }
  }
  for (let v = 0; v < 24; v++) {
    permUnrank(v, 4, tmp);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(tmp.slice(0, 4).map((x) => x + 8));
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const cp = idCp.slice(), co = z8.slice(), nep = ep.slice(), eo = z12.slice();
      applyMoveToArrays(cp, co, nep, eo, MOVES[m]);
      t.slicePermM[v * 10 + k] = permRank(nep.slice(8, 12).map((x) => x - 8));
    }
  }
  return t;
}

// Pruning tables: BFS depth from the solved coordinate. 255 = unvisited.
function buildPrune(moveTable, size, nMoves, start) {
  const pr = new Uint8Array(size).fill(255);
  pr[start] = 0;
  let depth = 0;
  let frontier = [start];
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (const s of frontier) {
      for (let m = 0; m < nMoves; m++) {
        const ns = moveTable[s * nMoves + m];
        if (pr[ns] === 255) { pr[ns] = depth; next.push(ns); }
      }
    }
    frontier = next;
  }
  return pr;
}
function buildPruneTables(mt) {
  // Solved state's coordinates: twist 0, flip 0, slice 494 (slice edges at
  // positions 8..11), corner perm 0, edge8 perm 0, slice perm 0.
  const solvedSlice = sliceCoord([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  return {
    twistP: buildPrune(mt.twistM, 2187, 18, 0),
    flipP: buildPrune(mt.flipM, 2048, 18, 0),
    sliceP: buildPrune(mt.sliceM, 495, 18, solvedSlice),
    cornP: buildPrune(mt.cornM, 40320, 10, 0),
    edgeP: buildPrune(mt.edgeM, 40320, 10, 0),
    slicePermP: buildPrune(mt.slicePermM, 24, 10, 0),
  };
}

// ---------------------------------------------------------------------------
// Search. Two IDA* searches over the move tables. All cutoffs are node counts
// (never the clock), so the output is identical on every run.
// ---------------------------------------------------------------------------

const SLICE_SOLVED = sliceCoord([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 494

// Collect up to maxPaths phase-1 paths of at most depthLimit moves that bring
// the cube into the phase-1 subgroup (twist 0, flip 0, slice solved). A beam
// search over the three coordinates: each level keeps the most promising
// states (lowest sum of the three lower bounds, deduplicated), so the work
// is bounded by beam width x depth x 18 moves instead of an exponential
// depth-first tree. Paths are recorded the moment the subgroup is reached,
// shortest first, and the search is fully deterministic.
function phase1Find(cube, depthLimit, mt, pt, ctx, maxPaths, beamWidth) {
  const tw0 = twistCoord(cube.co);
  const fl0 = flipCoord(cube.eo);
  const sl0 = sliceCoord(cube.ep);
  const paths = [];
  let beam = [{ tw: tw0, fl: fl0, sl: sl0, path: [], lastFace: -1 }];
  if (tw0 === 0 && fl0 === 0 && sl0 === SLICE_SOLVED) return [[]];
  for (let depth = 0; depth < depthLimit; depth++) {
    const remaining = depthLimit - depth - 1;
    const next = [];
    const seen = new Set();
    for (const st of beam) {
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (face === st.lastFace) continue;
        const ntw = mt.twistM[st.tw * 18 + m];
        const nfl = mt.flipM[st.fl * 18 + m];
        const nsl = mt.sliceM[st.sl * 18 + m];
        if (pt.twistP[ntw] > remaining || pt.flipP[nfl] > remaining || pt.sliceP[nsl] > remaining) continue;
        if (ntw === 0 && nfl === 0 && nsl === SLICE_SOLVED) {
          paths.push(st.path.concat(m));
          if (paths.length >= maxPaths) return paths;
          continue;
        }
        const key = (ntw * 2048 + nfl) * 495 + nsl;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ tw: ntw, fl: nfl, sl: nsl, path: st.path.concat(m), lastFace: face,
          h: pt.twistP[ntw] + pt.flipP[nfl] + pt.sliceP[nsl] });
      }
      ctx.nodes += 18;
      if (ctx.nodes >= ctx.limit) return paths;
    }
    if (next.length === 0) return paths;
    next.sort((a, b) => (a.h - b.h) || (a.tw - b.tw) || (a.fl - b.fl) || (a.sl - b.sl));
    beam = next.slice(0, beamWidth);
  }
  return paths;
}

// A phase-2 path of at most maxDepth moves from a cube already in the
// phase-1 subgroup; null when none fits. A single depth-first search that
// returns the first solution it reaches (the greedy move order tends to
// reach the solved state in few moves). Iterative deepening re-explores
// every level and proved far too expensive here. A transposition table
// prunes revisits.
function phase2Find(cube, maxDepth, mt, pt, ctx) {
  const cp0 = cornPermCoord(cube.cp);
  const ep0 = edge8Coord(cube.ep);
  const sp0 = slicePermCoord(cube.ep);
  const path = [];
  const tt = new Map();
  function dfs(cp, ep, sp, depth, lastFace) {
    if (ctx.nodes >= ctx.limit) return false;
    ctx.nodes++;
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (depth === 0) return false;
    if (Math.max(pt.cornP[cp], pt.edgeP[ep], pt.slicePermP[sp]) > depth) return false;
    const key = (cp * 40320 + ep) * 24 + sp;
    const prev = tt.get(key);
    if (prev !== undefined && prev >= depth) return false;
    tt.set(key, depth);
    const cands = [];
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      const ncp = mt.cornM[cp * 10 + k];
      const nep = mt.edgeM[ep * 10 + k];
      const nsp = mt.slicePermM[sp * 10 + k];
      if (pt.cornP[ncp] > depth - 1 || pt.edgeP[nep] > depth - 1 || pt.slicePermP[nsp] > depth - 1) continue;
      cands.push({ m, ncp, nep, nsp, h: pt.cornP[ncp] + pt.edgeP[nep] + pt.slicePermP[nsp],
        hm: Math.max(pt.cornP[ncp], pt.edgeP[nep], pt.slicePermP[nsp]) });
    }
    cands.sort((a, b) => (a.h - b.h) || (a.hm - b.hm) || (a.m - b.m));
    for (const c of cands) {
      path.push(c.m);
      if (dfs(c.ncp, c.nep, c.nsp, depth - 1, (c.m / 3) | 0)) return true;
      path.pop();
      if (ctx.nodes >= ctx.limit) return false;
    }
    return false;
  }
  if (dfs(cp0, ep0, sp0, maxDepth, -1)) return path.slice();
  return null;
}

// One attempt (a cube or its inverse) at a target total. A beam search
// collects up to 10 phase-1 paths of at most 12 moves, shortest first; each
// gets a phase-2 search. Paths are tried in order of (phase-1 length +
// phase-2 lower bound), so the most promising totals come first. Branch and
// bound: once a total of length L is known, a phase-1 path of length d1
// only gets a phase-2 search up to L-1-d1 moves. Returns the best path
// found for this attempt, or null.
function searchAttempt(att, mt, pt, ctx, bestLen, target, beamWidth) {
  let best = null;
  const paths = phase1Find(att, 12, mt, pt, ctx, 10, beamWidth);
  const scored = paths.map((p1) => {
    const mid = cloneCube(att);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    return { p1, mid, h2, total: p1.length + h2 };
  });
  scored.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
  // Pass 1: a tight phase-2 limit (lower bound + 3) so only near-optimal
  // phase-2 solutions are accepted; this keeps totals short.
  for (const s of scored) {
    if (ctx.nodes >= ctx.limit) break;
    const curBest = best ? best.length : bestLen;
    let limit2 = (curBest !== null ? curBest - 1 : target) - s.p1.length;
    if (limit2 > s.h2 + 3) limit2 = s.h2 + 3;
    if (limit2 > 18) limit2 = 18;
    if (limit2 < s.h2) continue;
    const p2 = phase2Find(s.mid, limit2, mt, pt, ctx);
    if (!p2) continue;
    const total = s.p1.concat(p2);
    if (!best || total.length < best.length) best = total;
    if (best.length <= 15) return best;
  }
  if (best) return best;
  // Pass 2: the looser target-based limit, so a solution is still found
  // when no path admits a near-optimal phase 2.
  for (const s of scored) {
    if (ctx.nodes >= ctx.limit) break;
    const curBest = best ? best.length : bestLen;
    let limit2 = (curBest !== null ? curBest - 1 : target) - s.p1.length;
    if (limit2 > 18) limit2 = 18;
    if (limit2 < s.h2) continue;
    const p2 = phase2Find(s.mid, limit2, mt, pt, ctx);
    if (!p2) continue;
    const total = s.p1.concat(p2);
    if (!best || total.length < best.length) best = total;
    if (best.length <= 15) return best;
  }
  return best;
}

// Solve one cube. Two attempts (the cube itself and its inverse, whose
// inverted solution also solves the cube), aiming at a total of 20 moves;
// if nothing is found, a fallback pass accepts any solution (phase 2 up to
// its 18-move diameter). Returns { moves } or null. The beam width controls
// how wide the phase-1 search runs; tryInverse skips the inverse attempt
// (saving the budget for the phase-2 searches on hard cubes).
function solveCube(cube, mt, pt, nodeBudget, beamWidth, tryInverse) {
  const ctx = { nodes: 0, limit: nodeBudget };
  let best = null;
  const attempts = tryInverse ? [cube, invertCube(cube)] : [cube];
  for (let a = 0; a < attempts.length; a++) {
    const found = searchAttempt(attempts[a], mt, pt, ctx, best ? best.length : null, 20, beamWidth);
    if (found) {
      const total = (tryInverse && a === 1) ? invertPath(found) : found;
      if (!best || total.length < best.length) best = total;
    }
    if (best && best.length <= 15) break;
    if (ctx.nodes >= ctx.limit) break;
  }
  if (!best) {
    for (let a = 0; a < attempts.length; a++) {
      const found = searchAttempt(attempts[a], mt, pt, ctx, null, 30, beamWidth);
      if (found) {
        best = (tryInverse && a === 1) ? invertPath(found) : found;
        break;
      }
      if (ctx.nodes >= ctx.limit) break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Driver. Reads every instance, solves it, replays the answer on the parsed
// cube to prove it really solves it, and writes solution.txt. Two passes:
// the second pass retries only cubes that came out unsolved or long, with a
// fresh node budget, keeping the better answer.
// ---------------------------------------------------------------------------

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const NODES_PER_CUBE = 2000000;

function pathText(moves) {
  return moves && moves.length > 0 ? moves.map((m) => MOVE_NAME[m]).join(' ') : '';
}

function solveOne(facelet, mt, pt) {
  let cube;
  try {
    cube = fromFacelet(facelet.trim());
  } catch {
    return null;
  }
  let best = solveCube(cube, mt, pt, NODES_PER_CUBE, 2000, true);
  if (!best || best.length > 18) {
    // Second pass for unsolved or long cubes: a much wider phase-1 beam
    // (hard cubes need it) and a larger budget, cube only so the budget is
    // not split with the inverse attempt.
    const second = solveCube(cube, mt, pt, NODES_PER_CUBE * 2, 10000, false);
    if (second && (!best || second.length < best.length)) best = second;
  }
  if (!best) return null;
  // Prove the answer: replay it on the parsed cube. A wrong answer scores
  // nothing and is worse than an empty one, so only keep a verified solve.
  const check = cloneCube(cube);
  applyPath(check, best);
  if (!isSolved(check)) return null;
  return best;
}

function main() {
  const mt = buildMoveTables();
  const pt = buildPruneTables(mt);
  let ids = [];
  try {
    ids = readdirSync(INPUT_DIR).sort();
  } catch {
    ids = [];
  }
  for (const id of ids) {
    const inFile = INPUT_DIR + '/' + id + '/cube.txt';
    if (!existsSync(inFile)) continue;
    const outDir = OUTPUT_DIR + '/' + id;
    mkdirSync(outDir, { recursive: true });
    let moves = null;
    try {
      const facelet = readFileSync(inFile, 'utf8');
      moves = solveOne(facelet, mt, pt);
    } catch {
      moves = null;
    }
    writeFileSync(outDir + '/solution.txt', pathText(moves) + '\n', 'utf8');
  }
}

// ---------------------------------------------------------------------------
// Self-test (node main.ts --selftest). In-memory checks only; it never touches
// /input or /output. Verifies the model, the tables and the solver against
// each other before the real run is graded.
// ---------------------------------------------------------------------------

function assert(cond, msg) {
  if (!cond) throw new Error('selftest failed: ' + msg);
}
function cubesEqual(a, b) {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}
function selfTest() {
  const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  const solved = solvedCube();
  assert(toFacelet(solved) === SOLVED, 'solved facelet string');
  assert(cubesEqual(fromFacelet(SOLVED), solved), 'parse solved cube');
  assert(SLICE_SOLVED === 494, 'solved slice coordinate is 494, got ' + SLICE_SOLVED);
  // Every quarter turn applied four times returns to solved; every move
  // followed by its inverse returns to solved.
  for (let face = 0; face < 6; face++) {
    const c = solvedCube();
    for (let k = 0; k < 4; k++) applyMove(c, face * 3);
    assert(isSolved(c), 'quarter turn x4 returns to solved, face ' + FACES[face]);
  }
  for (let m = 0; m < 18; m++) {
    const c = solvedCube();
    applyMove(c, m);
    applyMove(c, invertMove(m));
    assert(isSolved(c), 'move + inverse returns to solved, move ' + MOVE_NAME[m]);
  }
  // A fixed 17-move scramble (no cancelling neighbours) round-trips through
  // facelets and is solved by the solver.
  const scramble = [0, 4, 8, 9, 12, 17, 2, 3, 6, 10, 14, 7, 1, 5, 8, 11, 12];
  const scrambled = solvedCube();
  applyPath(scrambled, scramble);
  const facelet = toFacelet(scrambled);
  assert(cubesEqual(fromFacelet(facelet), scrambled), 'scramble facelet round-trip');
  const mt = buildMoveTables();
  const pt = buildPruneTables(mt);
  // Pruning tables are complete: every coordinate is reachable from solved.
  for (const [name, table] of [['twist', pt.twistP], ['flip', pt.flipP], ['slice', pt.sliceP],
    ['corn', pt.cornP], ['edge', pt.edgeP], ['slicePerm', pt.slicePermP]]) {
    let max = 0;
    for (let i = 0; i < table.length; i++) {
      assert(table[i] !== 255, name + ' pruning table has an unreachable state at ' + i);
      if (table[i] > max) max = table[i];
    }
    console.log('prune ' + name + ': size ' + table.length + ', max depth ' + max);
  }
  // Move tables agree with the cubie moves on the solved cube.
  for (let m = 0; m < 18; m++) {
    const c = solvedCube();
    applyMove(c, m);
    assert(twistCoord(c.co) === mt.twistM[0 * 18 + m], 'twist table agrees, move ' + MOVE_NAME[m]);
    assert(flipCoord(c.eo) === mt.flipM[0 * 18 + m], 'flip table agrees, move ' + MOVE_NAME[m]);
    assert(sliceCoord(c.ep) === mt.sliceM[494 * 18 + m], 'slice table agrees, move ' + MOVE_NAME[m]);
  }
  // Move tables agree with the cubie moves on scrambled states too: build
  // 24 deterministic states, apply every move both ways and compare the
  // resulting coordinates. This catches a wrong coordinate conversion that
  // the solved-state check above cannot see.
  const probeSeqs = [
    [0, 4, 8, 9, 12, 17, 2, 3, 6, 10, 14, 7, 1, 5, 8, 11, 12],
    [3, 3, 6, 9, 15, 0, 12, 4, 16, 2, 7, 11, 5, 13, 1, 8, 10, 14],
    [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    [1, 1, 1, 4, 4, 7, 7, 10, 10, 13, 13, 16, 16, 0, 3, 6, 9, 12],
  ];
  for (const seq of probeSeqs) {
    const c = solvedCube();
    applyPath(c, seq);
    // Phase-1 coordinates.
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      assert(twistCoord(d.co) === mt.twistM[twistCoord(c.co) * 18 + m],
        'twist table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
      assert(flipCoord(d.eo) === mt.flipM[flipCoord(c.eo) * 18 + m],
        'flip table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
      assert(sliceCoord(d.ep) === mt.sliceM[sliceCoord(c.ep) * 18 + m],
        'slice table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
    }
    // Phase-2 coordinates (only the 10 phase-2 moves keep the cube inside
    // the subgroup, so compare those).
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const d = cloneCube(c);
      applyMove(d, m);
      assert(cornPermCoord(d.cp) === mt.cornM[cornPermCoord(c.cp) * 10 + k],
        'corn table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
      assert(edge8Coord(d.ep) === mt.edgeM[edge8Coord(c.ep) * 10 + k],
        'edge table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
      assert(slicePermCoord(d.ep) === mt.slicePermM[slicePermCoord(c.ep) * 10 + k],
        'slicePerm table agrees on scrambled state, move ' + MOVE_NAME[m] + ' seq ' + seq);
    }
  }
  console.log('move tables agree with cubie moves on scrambled states');
  const solution = solveCube(scrambled, mt, pt, NODES_PER_CUBE, 2000, true);
  assert(solution !== null, 'scramble is solved');
  const check = cloneCube(scrambled);
  applyPath(check, solution);
  assert(isSolved(check), 'solution replays to solved');
  console.log('scramble solved in ' + solution.length + ' moves: ' + pathText(solution));
  assert(solution.length <= 26, 'scramble solution is short, got ' + solution.length);
  console.log('SELFTEST OK');
}

if (process.argv.includes('--selftest')) {
  selfTest();
} else {
  main();
}
