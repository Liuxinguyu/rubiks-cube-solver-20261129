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
// A cube state is reachable by face turns iff the corner twist sums to a
// multiple of 3, the edge flip sums to an even number, and the corner and
// edge permutations have the same parity.
function cubeParity(p) {
  const seen = new Array(p.length).fill(false);
  let cycles = 0;
  for (let i = 0; i < p.length; i++) {
    if (seen[i]) continue;
    cycles++;
    let j = i;
    while (!seen[j]) { seen[j] = true; j = p[j]; }
  }
  return (p.length - cycles) % 2;
}
function isValidCube(c) {
  let tw = 0, fl = 0;
  for (let i = 0; i < 8; i++) tw += c.co[i];
  for (let i = 0; i < 12; i++) fl += c.eo[i];
  return tw % 3 === 0 && fl % 2 === 0 && cubeParity(c.cp) === cubeParity(c.ep);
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

// Normalization (round 2, experiment 1a): merge adjacent moves on the same
// face. Two adjacent moves on face f total (p1+1)+(p2+1) quarter turns mod 4:
// 0 -> both vanish, 1 -> quarter, 2 -> half, 3 -> counter-quarter. The
// phase-1 path and the phase-2 path each have no same-face adjacency, so the
// only place this can fire is the phase-1/phase-2 boundary; the merged move
// is still a legal move and the merged path solves the same cube (verified
// by the replay check in solveOne). Measured on v2's trajectories: 1 merge
// in 60 cubes (holdout-103 i008, 28 -> 27 moves, +1,732 on that group).
function normalizePath(path) {
  const out = [];
  for (const m of path) {
    const top = out.length ? out[out.length - 1] : -1;
    if (top >= 0 && ((top / 3) | 0) === ((m / 3) | 0)) {
      const total = ((top % 3) + 1 + (m % 3) + 1) % 4;
      out.pop();
      if (total === 1) out.push(((m / 3) | 0) * 3 + 0);
      else if (total === 2) out.push(((m / 3) | 0) * 3 + 1);
      else if (total === 3) out.push(((m / 3) | 0) * 3 + 2);
    } else {
      out.push(m);
    }
  }
  return out;
}

// Whole-cube rotations, for the three-axis search (experiment A). A rotation
// is a 3x3 map over the coordinate axes. Each facelet sits at a physical
// position with an outward normal, derived from the facelet tables above:
// U: x=col-1, y=+1, z=1-row; R: x=+1, y=1-row, z=col-1; F: x=col-1,
// y=1-row, z=-1; D: x=col-1, y=-1, z=row-1; L: x=-1, y=1-row, z=1-col;
// B: x=1-col, y=1-row, z=+1. (Checked against the corner/edge tables:
// UBR is U3/B1/R3, DFR is D3/F9/R7.) Rotating the cube permutes the 54
// facelets; the permutation and the face map are computed from the matrices,
// not hand-listed.
//
// A bare rotation of the STATE is the wrong tool here: a rotation is not a
// face turn, so the rotated state leaves the cube group (its corner/edge
// parities disagree) and no face-turn sequence can solve it. The right tool
// is CONJUGATION: to use another axis as the phase-1 axis, solve
// C† = R·C·R⁻¹ (R maps the U/D axis onto the target axis) with the usual
// U/D solver, then conjugate the solution back (each move's face through
// R⁻¹). Conjugation stays inside the cube group because R normalises it:
// R·(face turn)·R⁻¹ is the face turn of the image face.
const FACELET_POS = [];
const FACELET_NORM = [];
const FACE_NORM = [[0, 1, 0], [1, 0, 0], [0, 0, -1], [0, -1, 0], [-1, 0, 0], [0, 0, 1]];
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let p;
      if (f === 0) p = [c - 1, 1, 1 - r];
      else if (f === 1) p = [1, 1 - r, c - 1];
      else if (f === 2) p = [c - 1, 1 - r, -1];
      else if (f === 3) p = [c - 1, -1, r - 1];
      else if (f === 4) p = [-1, 1 - r, 1 - c];
      else p = [1 - c, 1 - r, 1];
      FACELET_POS.push(p);
      FACELET_NORM.push(FACE_NORM[f]);
    }
  }
}
function buildRotation(rot) {
  const key = (p, n) => p[0] + ',' + p[1] + ',' + p[2] + '|' + n[0] + ',' + n[1] + ',' + n[2];
  const index = new Map();
  for (let j = 0; j < 54; j++) index.set(key(FACELET_POS[j], FACELET_NORM[j]), j);
  const destOf = new Array(54);
  for (let i = 0; i < 54; i++) {
    const d = index.get(key(rot(FACELET_POS[i]), rot(FACELET_NORM[i])));
    if (d === undefined) throw new Error('rotation does not map facelet ' + i);
    destOf[i] = d;
  }
  // faceImage[f] = the face that face f's normal rotates to; invFace is its
  // inverse, used to map a solution found on the rotated cube back: a move
  // on face f in the rotated frame is the move on face R^-1(f) originally.
  const faceImage = new Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = rot(FACE_NORM[f]);
    faceImage[f] = FACE_NORM.findIndex((n) => n[0] === rn[0] && n[1] === rn[1] && n[2] === rn[2]);
  }
  const invFace = new Array(6);
  for (let f = 0; f < 6; f++) invFace[faceImage[f]] = f;
  return { destOf, invFace, faceImage };
}
// The three axes: identity (U/D stays the special axis), a quarter turn
// about z taking R to U, and a quarter turn about x taking F to U.
const ROTATIONS = [
  buildRotation(([x, y, z]) => [x, y, z]),
  buildRotation(([x, y, z]) => [-y, x, z]),
  buildRotation(([x, y, z]) => [x, -z, y]),
];
function rotateCube(cube, rot) {
  const s = toFacelet(cube);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.destOf[i]] = s[i];
  return fromFacelet(out.join(''));
}
function mapPathBack(path, invFace) {
  return path.map((m) => invFace[(m / 3) | 0] * 3 + (m % 3));
}

// Compose two cubie arrangements: "a after b", the same convention as
// applyMoveToArrays (a move applied to a state).
function composeStates(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = b.cp[a.cp[to]]; co[to] = (b.co[a.cp[to]] + a.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = b.ep[a.ep[to]]; eo[to] = (b.eo[a.ep[to]] + a.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
// Each rotation as a cubie permutation, read off the rotated solved cube.
// (Not a reachable cube state on its own — only the piece permutation of
// the rotation, used to conjugate states into another axis frame.)
const ROT_CUBIE = ROTATIONS.map((rot) => rotateCube(solvedCube(), rot));
const ROT_CUBIE_INV = ROT_CUBIE.map((r) => invertCube(r));
function conjugateBy(cube, r, rInv) {
  return composeStates(r, composeStates(cube, rInv));
}
function conjugateCube(cube, ax) {
  if (ax === 0) return cube;
  return conjugateBy(cube, ROT_CUBIE[ax], ROT_CUBIE_INV[ax]);
}
function unconjugateCube(cube, ax) {
  if (ax === 0) return cube;
  return conjugateBy(cube, ROT_CUBIE_INV[ax], ROT_CUBIE[ax]);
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
  const tables = {
    twistP: buildPrune(mt.twistM, 2187, 18, 0),
    flipP: buildPrune(mt.flipM, 2048, 18, 0),
    sliceP: buildPrune(mt.sliceM, 495, 18, solvedSlice),
    cornP: buildPrune(mt.cornM, 40320, 10, 0),
    edgeP: buildPrune(mt.edgeM, 40320, 10, 0),
    slicePermP: buildPrune(mt.slicePermM, 24, 10, 0),
  };
  if (V6_A4) {
    const joint = buildJointPrune(mt);
    tables.twistSliceP = joint.table;
    V6_A4_STATS = { unvisited: joint.unvisited, maxDepth: joint.maxDepth, buildMs: joint.buildMs, reached: joint.reached };
  }
  return tables;
}

// v6 A4: joint (twist, slice) pruning table, 2187*495 = 1,082,565 entries.
// BFS from solved (twist 0, slice 494) over the 18 HTM moves, reusing the
// existing twistM and sliceM move tables. The joint distance is the exact
// distance in the (twist, slice) projection, so it is admissible and is
// >= max(twistP, sliceP) everywhere. Storage is a Uint8Array (1.03 MiB);
// the BFS queue is an Int32Array (4.13 MiB, transient during the build).
function buildJointPrune(mt) {
  const t0 = Date.now();
  const N_TW = 2187, N_SL = 495;
  const table = new Uint8Array(N_TW * N_SL).fill(255);
  const start = 0 * N_SL + 494;
  table[start] = 0;
  const queue = new Int32Array(N_TW * N_SL);
  let qh = 0, qt = 0;
  queue[qt++] = start;
  let maxDepth = 0;
  while (qh < qt) {
    const cur = queue[qh++];
    const d = table[cur];
    const tw = (cur / N_SL) | 0;
    const sl = cur % N_SL;
    const nd = d + 1;
    for (let m = 0; m < 18; m++) {
      const ntw = mt.twistM[tw * 18 + m];
      const nsl = mt.sliceM[sl * 18 + m];
      const ni = ntw * N_SL + nsl;
      if (table[ni] === 255) { table[ni] = nd; if (nd > maxDepth) maxDepth = nd; queue[qt++] = ni; }
    }
  }
  let unvisited = 0;
  for (let i = 0; i < table.length; i++) if (table[i] === 255) unvisited++;
  return { table, unvisited, maxDepth, buildMs: Date.now() - t0, reached: qt };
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
      V6_P1_EXPAND++;
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (face === st.lastFace) continue;
        const ntw = mt.twistM[st.tw * 18 + m];
        const nfl = mt.flipM[st.fl * 18 + m];
        const nsl = mt.sliceM[st.sl * 18 + m];
        if (V6_A4 ? (pt.twistSliceP[ntw * 495 + nsl] > remaining || pt.flipP[nfl] > remaining) : (pt.twistP[ntw] > remaining || pt.flipP[nfl] > remaining || pt.sliceP[nsl] > remaining)) continue;
        if (ntw === 0 && nfl === 0 && nsl === SLICE_SOLVED) {
          paths.push(st.path.concat(m));
          if (paths.length >= maxPaths) return paths;
          continue;
        }
        const key = (ntw * 2048 + nfl) * 495 + nsl;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ tw: ntw, fl: nfl, sl: nsl, path: st.path.concat(m), lastFace: face,
          h: V6_A4 ? (pt.twistSliceP[ntw * 495 + nsl] + pt.flipP[nfl]) : (pt.twistP[ntw] + pt.flipP[nfl] + pt.sliceP[nsl]) });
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

// ---------------------------------------------------------------------------
// v5 phase-1 rework (round 4). A2: layered beam with a recoverable frontier.
// phase1Beam runs the beam search and returns { paths, frontier }: paths are
// the phase-1 paths found (shortest first), frontier is the unexpanded tier
// — per depth, the states generated but NOT selected into the beam, best-h
// first. A resume call (phase1Resume) expands that tier, so the two tiers
// together cover twice the beam width without re-expanding the first tier.
// Everything is deterministic (sorted by (h, tw, fl, sl) at every step), so
// a resume never changes the first tier's output. The v4 phase1Find above
// is left untouched and is used whenever V5_A2 is off, so the ablation
// compares the two beam implementations cleanly.
// ---------------------------------------------------------------------------

const V6_A4 = process.env.V6_A4_OFF === '1' ? 0 : 1; // round 6 A4: joint (twist, slice) pruning table; 0 = v5 behaviour (three separate tables)
let V6_A4_STATS = null; // { unvisited, maxDepth, buildMs, reached } from the joint build
let V6_P1_EXPAND = 0; // round 6 diagnostic: phase-1 beam states expanded (all calls, current cube)

const V5_A1 = 1; // per-cube 24-slot pool (round 4, A1); 0 = v4 per-frame pool
const V5_A2 = 1; // layered beam + frontier resume (round 4, A2); 0 = v4 beam
const V5_RESUME = 1; // second pass resumes the frontier (1) or fresh wide beam (0)
const V5_BEAM1 = 2000; // v5 first-pass beam width (768 per the round-4 plan; 2000 = v4 width, for ablation)
const V5_RR = 0; // round-robin the pooled phase-2 try order across frames (1) or global (d1+h2) sort (0)
const V5_BEAM_IMPL = 1; // first-pass beam implementation: 1 = phase1Beam (v5), 0 = phase1Find (v4) — ablation only
const V5_DBG = 0; // debug: log first-pass length per cube to stderr (remove before acceptance)
const V5_D_GATE = 1; // (d) inv2 gate: 1 = gap-based (run whenever still >=24 after ID), 0 = v4 idGain<=1 gate
const V5_SECOND_MULT = 2; // second-pass budget multiplier (v4 = 2); 1 = same as first pass, for the wall budget
const V5_A3 = 0; // probe-first frame ordering (round 4, A3); 0 = fixed order

function beamInitState(cube, pt) {
  const tw = twistCoord(cube.co);
  const fl = flipCoord(cube.eo);
  const sl = sliceCoord(cube.ep);
  return { tw, fl, sl, path: [], lastFace: -1,
    h: V6_A4 ? (pt.twistSliceP[tw * 495 + sl] + pt.flipP[fl]) : (pt.twistP[tw] + pt.flipP[fl] + pt.sliceP[sl]) };
}

function phase1Beam(startByDepth, depthLimit, mt, pt, ctx, maxPaths, beamWidth) {
  // startByDepth: Map depth -> states {tw,fl,sl,path,lastFace,h}.
  // Fresh search: {0: [initial state]}. Resume: the recorded frontier.
  const paths = [];
  const frontier = new Map(); // depth -> states beyond the beam, best-h first
  const carry = new Map(); // depth -> children of the previous depth's beam
  const depths = Array.from(startByDepth.keys()).sort((a, b) => a - b);
  const minDepth = depths.length ? depths[0] : 0;
  for (let depth = minDepth; depth < depthLimit; depth++) {
    const src = (startByDepth.get(depth) || []).concat(carry.get(depth) || []);
    if (src.length === 0) break;
    src.sort((a, b) => (a.h - b.h) || (a.tw - b.tw) || (a.fl - b.fl) || (a.sl - b.sl));
    const seen = new Set();
    const cands = [];
    for (const st of src) {
      const key = (st.tw * 2048 + st.fl) * 495 + st.sl;
      if (seen.has(key)) continue;
      seen.add(key);
      cands.push(st);
    }
    const beam = cands.slice(0, beamWidth);
    const rest = cands.slice(beamWidth);
    if (rest.length) frontier.set(depth, rest);
    if (beam.length === 0) break;
    const remaining = depthLimit - depth - 1;
    const next = [];
    const seenNext = new Set();
    for (const st of beam) {
      V6_P1_EXPAND++;
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (face === st.lastFace) continue;
        const ntw = mt.twistM[st.tw * 18 + m];
        const nfl = mt.flipM[st.fl * 18 + m];
        const nsl = mt.sliceM[st.sl * 18 + m];
        if (V6_A4 ? (pt.twistSliceP[ntw * 495 + nsl] > remaining || pt.flipP[nfl] > remaining) : (pt.twistP[ntw] > remaining || pt.flipP[nfl] > remaining || pt.sliceP[nsl] > remaining)) continue;
        if (ntw === 0 && nfl === 0 && nsl === SLICE_SOLVED) {
          paths.push(st.path.concat(m));
          if (paths.length >= maxPaths) return { paths, frontier };
          continue;
        }
        const key = (ntw * 2048 + nfl) * 495 + nsl;
        if (seenNext.has(key)) continue;
        seenNext.add(key);
        next.push({ tw: ntw, fl: nfl, sl: nsl, path: st.path.concat(m), lastFace: face,
          h: V6_A4 ? (pt.twistSliceP[ntw * 495 + nsl] + pt.flipP[nfl]) : (pt.twistP[ntw] + pt.flipP[nfl] + pt.sliceP[nsl]) });
      }
      ctx.nodes += 18;
      if (ctx.nodes >= ctx.limit) return { paths, frontier };
    }
    if (next.length === 0) break;
    carry.set(depth + 1, next);
  }
  return { paths, frontier };
}

// Resume a recorded frontier tier: the beam at each depth is the frontier
// states themselves (best-h first, up to beamWidth); their children merge
// with the next depth's frontier states. Returns { paths, frontier } for
// the next tier (a further resume is possible but the v5 design uses one).
function phase1Resume(frontier, depthLimit, mt, pt, ctx, maxPaths, beamWidth) {
  return phase1Beam(frontier, depthLimit, mt, pt, ctx, maxPaths, beamWidth);
}

// A phase-2 path of at most maxDepth moves from a cube already in the
// phase-1 subgroup; null when none fits. A single depth-first search that
// returns the first solution it reaches (the greedy move order tends to
// reach the solved state in few moves). Iterative deepening re-explores
// every level and proved far too expensive here. A transposition table
// prunes revisits.
//
// Experiment 1b (boundary-aware search). BOUNDARY_MODE 0 = v1 behaviour
// (the phase-2 search knows nothing about the phase-1 boundary).
// BOUNDARY_MODE 1: phase2Find takes the phase-1 path's last face and
// power; a first move on that face merges with it (R + R2 -> R' costs 0
// extra moves, R2 + R2 cancels and costs -1), so the DFS may search 1-2
// levels deeper on that branch. Only the first move is discounted (deeper
// moves always cost 1), so the depth still strictly decreases after the
// first move and the search terminates. The returned path is the naive
// concatenation; solveOne's normalizePath merges the boundary pair in the
// final answer. The phase-1 last move is never U/D (a U/D move preserves
// twist/flip/slice, so it can never be the move that first enters the
// subgroup), so the boundary face is always a side face and its first
// phase-2 move is always the half turn.
const BOUNDARY_MODE = 0; // REVERTED (round 2): the boundary-aware search fails its bar (see NOTES) — median +2,660 < +5k, worst group -36,714. Normalization (1a) stays.

function phase2Find(cube, maxDepth, mt, pt, ctx, boundaryFace, boundaryPow) {
  const cp0 = cornPermCoord(cube.cp);
  const ep0 = edge8Coord(cube.ep);
  const sp0 = slicePermCoord(cube.ep);
  const path = [];
  const tt = new Map();
  function dfs(cp, ep, sp, depth, lastFace, first) {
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
      // Cost of this move in merged accounting: 1 normally; 0 when it
      // merges with the phase-1 boundary move into a single move; -1 when
      // the two cancel. Only the first move of the phase-2 path can merge.
      let cost = 1;
      if (first && BOUNDARY_MODE && boundaryFace !== undefined && boundaryFace >= 0) {
        const face = (c.m / 3) | 0;
        if (face === boundaryFace) {
          const merged = ((boundaryPow + 1) + ((c.m % 3) + 1)) % 4;
          cost = merged === 0 ? -1 : 0;
        }
      }
      path.push(c.m);
      if (dfs(c.ncp, c.nep, c.nsp, depth - cost, (c.m / 3) | 0, false)) return true;
      path.pop();
      if (ctx.nodes >= ctx.limit) return false;
    }
    return false;
  }
  if (dfs(cp0, ep0, sp0, maxDepth, -1, true)) return path.slice();
  return null;
}

// One attempt (a cube or its inverse) at a target total. A beam search
// collects up to 10 phase-1 paths of at most 12 moves, shortest first; each
// gets a phase-2 search. Paths are tried in order of (phase-1 length +
// phase-2 lower bound), so the most promising totals come first. Branch and
// bound: once a total of length L is known, a phase-1 path of length d1
// only gets a phase-2 search up to L-1-d1 moves. Returns the best path
// found for this attempt, or null.
// Experiment B (candidate pool). POOL_MODE 0 = v1 rule: phase 1 keeps the
// first 10 paths it collects, phase 2 tries them in (d1 + h2) order.
// POOL_MODE 1 = new rule: phase 1 collects up to 30 paths; the pool is
// deduplicated by entry state (phase 2 depends only on the entry state —
// phase2Find starts with lastFace = -1, so it never uses the boundary
// move — hence the shorter prefix dominates and is kept); then fixed slots
// are reserved per phase-1 length (at most 3 per d1 value) so the pool
// stays diverse in d1 instead of being crowded by one length, and the
// remaining slots fill in (d1 + h2) order. Same 10 phase-2 tries and same
// node budget as the old rule.
const POOL_MODE = 0;

function midKey(c) {
  return c.co.join(',') + '|' + c.cp.join(',') + '|' + c.eo.join(',') + '|' + c.ep.join(',');
}

// v4 shortening pool (round 3, experiment b): every phase-2 candidate
// searchAttempt tries is recorded here with its frame, so the shortening
// stage can re-search its phase-2 suffix by iterative deepening and
// reconstruct the full solution. Cleared at the start of each solveOne;
// the mode-3 re-solve and the inverse second pass append to it, which is
// harmless (the pool is consumed by the ID stage before they run).
const SHORT_POOL = [];
let SHORT_FRAME = null; // { invFace, inv, ax } — set by the caller before each searchAttempt
// v5 (round 4): per-frame phase-1 records for the frontier resume.
// FRAME_P1 maps ax*2+(inv?1:0) -> { paths, frontier } from the first pass.
// SEARCH_RESUME / SEARCH_RECORD_KEY are set by the v5 first/second pass
// around a searchAttempt call; they are null in the v4 path.
const FRAME_P1 = new Map();
let SEARCH_RESUME = null;
let SEARCH_RECORD_KEY = null;

// Experiment C (phase-2 budget). C_MODE 0 = v1: tight pass (h2+3) over
// all candidates, then the loose target-based pass only if nothing was
// found; no per-candidate cap. C_MODE 1 = per-candidate node cap only
// (each phase2Find call is capped at C_CAP nodes so one candidate cannot
// eat the whole remaining budget). C_MODE 2 = deep pass only: after the
// tight pass finds a best L, the top C_DEEP_K candidates that can still
// improve (d1 + h2 + 4 < L) are retried at depth h2+4. C_MODE 3 = both.
// The deep pass only adds solutions whose phase-2 depth is exactly
// h2+4 (the tight pass already covers up to h2+3), so it is expected to
// be a small, targeted gain; the cap is expected to matter most in the
// wide-beam second pass.
const C_MODE = 2;
const C_CAP = 100000;
const C_DEEP_K = 3;

function phase2Capped(mid, limit2, mt, pt, ctx, cap, boundaryFace, boundaryPow) {
  if (!cap) return phase2Find(mid, limit2, mt, pt, ctx, boundaryFace, boundaryPow);
  const saved = ctx.limit;
  ctx.limit = Math.min(ctx.limit, ctx.nodes + cap);
  const r = phase2Find(mid, limit2, mt, pt, ctx, boundaryFace, boundaryPow);
  ctx.limit = saved;
  return r;
}

// ---------------------------------------------------------------------------
// Round 6 step 2: resumable phase-2 DFS task.
// The recursive phase2Find cannot be resumed: a node cap abandons its
// stack, and re-running repeats the work (round 1 measured the cap-only
// variant C_MODE 1 at -9,175 on practice and rejected it). This task keeps
// the explicit DFS stack + transposition map in memory and steps it in
// node slices, so a capped task resumes with zero re-run. The iterative
// loop mirrors the recursive dfs exactly: one ctx.nodes++ per node visit
// (before the solved/depth/prune/tt checks), same candidate generation /
// filter / sort, same boundary cost (dead while BOUNDARY_MODE is 0), same
// tt key and "prev >= depth" prune. A frame's idx == -1 means "pushed but
// not yet visited"; the visit is where the node is counted. When a slice
// or the shared budget runs out mid-search the step returns 'capped' with
// the stack left at the frontier, so the next step continues exactly where
// this one stopped. Verify with --task-verify (recursive vs task, sliced)
// before any interleaved run counts.
// ---------------------------------------------------------------------------
function phase2Task(mid, maxDepth, mt, pt, boundaryFace, boundaryPow) {
  return {
    mt, pt, boundaryFace, boundaryPow,
    stack: [{
      cp: cornPermCoord(mid.cp), ep: edge8Coord(mid.ep), sp: slicePermCoord(mid.ep),
      depth: maxDepth, lastFace: -1, first: true, cands: null, idx: -1,
    }],
    path: [],
    tt: new Map(),
    done: false,
  };
}

function phase2Step(task, ctx, slice) {
  // Steps the task for up to `slice` more node visits (ctx.nodes
  // increments). Returns { status, path, nodes }: 'found' (path is the
  // phase-2 suffix), 'exhausted' (no solution at this depth), or 'capped'
  // (slice or shared budget spent; call again to resume — stack and tt
  // are preserved, nothing is re-run).
  const { mt, pt } = task;
  const stack = task.stack;
  const path = task.path;
  const tt = task.tt;
  let used = 0;
  while (stack.length > 0) {
    const fr = stack[stack.length - 1];
    if (fr.idx === -1) {
      // First visit of this node: mirrors the top of recursive dfs.
      if (ctx.nodes >= ctx.limit || used >= slice) return { status: 'capped', path: null, nodes: used };
      ctx.nodes++; used++;
      if (fr.cp === 0 && fr.ep === 0 && fr.sp === 0) {
        task.done = true;
        return { status: 'found', path: path.slice(), nodes: used };
      }
      if (fr.depth === 0) { stack.pop(); if (stack.length > 0) path.pop(); continue; }
      if (Math.max(pt.cornP[fr.cp], pt.edgeP[fr.ep], pt.slicePermP[fr.sp]) > fr.depth) {
        stack.pop(); if (stack.length > 0) path.pop(); continue;
      }
      const key = (fr.cp * 40320 + fr.ep) * 24 + fr.sp;
      const prev = tt.get(key);
      if (prev !== undefined && prev >= fr.depth) {
        stack.pop(); if (stack.length > 0) path.pop(); continue;
      }
      tt.set(key, fr.depth);
      const cands = [];
      for (let k = 0; k < 10; k++) {
        const m = PHASE2_MOVES[k];
        const face = (m / 3) | 0;
        if (face === fr.lastFace) continue;
        const ncp = mt.cornM[fr.cp * 10 + k];
        const nep = mt.edgeM[fr.ep * 10 + k];
        const nsp = mt.slicePermM[fr.sp * 10 + k];
        if (pt.cornP[ncp] > fr.depth - 1 || pt.edgeP[nep] > fr.depth - 1 || pt.slicePermP[nsp] > fr.depth - 1) continue;
        cands.push({ m, ncp, nep, nsp,
          h: pt.cornP[ncp] + pt.edgeP[nep] + pt.slicePermP[nsp],
          hm: Math.max(pt.cornP[ncp], pt.edgeP[nep], pt.slicePermP[nsp]) });
      }
      cands.sort((a, b) => (a.h - b.h) || (a.hm - b.hm) || (a.m - b.m));
      fr.cands = cands;
      fr.idx = 0;
    }
    if (fr.idx < fr.cands.length) {
      const c = fr.cands[fr.idx++];
      let cost = 1;
      if (fr.first && BOUNDARY_MODE && task.boundaryFace !== undefined && task.boundaryFace >= 0) {
        const face = (c.m / 3) | 0;
        if (face === task.boundaryFace) {
          const merged = ((task.boundaryPow + 1) + ((c.m % 3) + 1)) % 4;
          cost = merged === 0 ? -1 : 0;
        }
      }
      path.push(c.m);
      stack.push({
        cp: c.ncp, ep: c.nep, sp: c.nsp,
        depth: fr.depth - cost, lastFace: (c.m / 3) | 0, first: false,
        cands: null, idx: -1,
      });
      continue;
    }
    // All candidates tried: this node is exhausted; backtrack.
    stack.pop();
    if (stack.length > 0) path.pop();
  }
  task.done = true;
  return { status: 'exhausted', path: null, nodes: used };
}

// The entry that produced the current best in the last tryPoolEntries call
// (set on every best improvement, all three passes). The v5 pooled first
// pass reads it to learn which frame (axis) produced the winning solution;
// the v4 path never reads it.
let LAST_POOL_WINNER = null;

// Map a pooled candidate's full path back through its own frame: invert
// first (if the attempt was on the inverse cube), then map faces back
// through R^-1. Length-preserving, so branch-and-bound comparisons are
// unaffected by whether the mapping has been applied yet.
function mapPoolEntry(s, total) {
  let out = total;
  if (s.inv) out = invertPath(out);
  if (s.invFace !== null && s.invFace !== undefined) out = mapPathBack(out, s.invFace);
  return out;
}

// The three phase-2 passes over a candidate pool, shared by the v4
// per-frame searchAttempt and the v5 pooled first pass. Entries carry their
// own frame info ({p1, mid, h2, invFace, inv, ax}). When mapEntries is
// true the returned path is mapped back through the entry's frame (pooled
// case); otherwise it is returned in the attempt frame and the caller maps
// it (v4 case). SHORT_POOL is fed the unmapped (p1, p2) in both cases,
// exactly as the v4 searchAttempt did: in the v4 case from SHORT_FRAME, in
// the pooled case from the entry's own frame info.
// One pooled phase-2 over a list of phase-1 entries (the v4
// searchAttempt's three passes, refactored to take an explicit entry list
// so the v5 first pass can try all six frames' candidates in one shared
// budget). The three passes run over the whole pool in order (tight,
// deep, loose); the per-frame-group variant was tried and REVERTED —
// running the loose pass per group burned the budget on the first group's
// unbounded target-30 search and made holdout-105 worse (541,677 vs
// 550,179). mapEntries=true means the entries carry their own frame info
// (v5 case); false means SHORT_FRAME supplies it (v4 case). SHORT_POOL is
// fed the unmapped (p1, p2) in both cases, exactly as the v4 searchAttempt
// did: in the v4 case from SHORT_FRAME, in the pooled case from the
// entry's own frame info.
function tryPoolEntries(entries, mt, pt, ctx, bestLen, target, mapEntries) {
  let best = null;
  const cap = (C_MODE === 1 || C_MODE === 3) ? C_CAP : 0;
  const pool = entries;
  function pushShort(s, p2) {
    if (mapEntries) {
      SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length,
        invFace: s.invFace, inv: s.inv, ax: s.ax });
    } else if (SHORT_FRAME) {
      SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length,
        invFace: SHORT_FRAME.invFace, inv: SHORT_FRAME.inv, ax: SHORT_FRAME.ax });
    }
  }
  // Pass 1: a tight phase-2 limit (lower bound + 3) so only near-optimal
  // phase-2 solutions are accepted; this keeps totals short.
  for (const s of pool) {
    if (ctx.nodes >= ctx.limit) break;
    const curBest = best ? best.length : bestLen;
    let limit2 = (curBest !== null ? curBest - 1 : target) - s.p1.length;
    if (limit2 > s.h2 + 3) limit2 = s.h2 + 3;
    if (limit2 > 18) limit2 = 18;
    if (limit2 < s.h2) continue;
    const lastM = s.p1[s.p1.length - 1];
    const p2 = phase2Capped(s.mid, limit2, mt, pt, ctx, cap, (lastM / 3) | 0, lastM % 3);
    if (!p2) continue;
    pushShort(s, p2);
    let total = s.p1.concat(p2);
    if (mapEntries) total = mapPoolEntry(s, total);
    if (!best || total.length < best.length) { best = total; LAST_POOL_WINNER = s; }
    if (best.length <= 15) return best;
  }
  // Pass 2 (C_MODE 2/3 only): one extra depth level (h2+4) for the few
  // candidates that can still beat the best. Runs only when pass 1 found
  // a solution.
  if (best && (C_MODE === 2 || C_MODE === 3)) {
    const L = best.length;
    let tried = 0;
    for (const s of pool) {
      if (tried >= C_DEEP_K) break;
      if (ctx.nodes >= ctx.limit) break;
      if (s.p1.length + s.h2 + 4 >= L) continue;
      let limit2 = Math.min(L - 1 - s.p1.length, s.h2 + 4);
      if (limit2 > 18) limit2 = 18;
      if (limit2 < s.h2) continue;
      tried++;
      const lastM2 = s.p1[s.p1.length - 1];
      const p2 = phase2Capped(s.mid, limit2, mt, pt, ctx, cap, (lastM2 / 3) | 0, lastM2 % 3);
      if (!p2) continue;
      pushShort(s, p2);
      let total = s.p1.concat(p2);
      if (mapEntries) total = mapPoolEntry(s, total);
      if (total.length < best.length) { best = total; LAST_POOL_WINNER = s; }
      if (best.length <= 15) return best;
    }
  }
  if (best) return best;
  // Pass 3: the looser target-based limit, so a solution is still found
  // when no path admits a near-optimal phase 2.
  for (const s of pool) {
    if (ctx.nodes >= ctx.limit) break;
    const curBest = best ? best.length : bestLen;
    let limit2 = (curBest !== null ? curBest - 1 : target) - s.p1.length;
    if (limit2 > 18) limit2 = 18;
    if (limit2 < s.h2) continue;
    const lastM3 = s.p1[s.p1.length - 1];
    const p2 = phase2Capped(s.mid, limit2, mt, pt, ctx, cap, (lastM3 / 3) | 0, lastM3 % 3);
    if (!p2) continue;
    pushShort(s, p2);
    let total = s.p1.concat(p2);
    if (mapEntries) total = mapPoolEntry(s, total);
    if (!best || total.length < best.length) { best = total; LAST_POOL_WINNER = s; }
    if (best.length <= 15) return best;
  }
  return best;
}

function searchAttempt(att, mt, pt, ctx, bestLen, target, beamWidth) {
  // Phase-1 collection. V5_A2 uses the layered beam (phase1Beam) and
  // optionally resumes a recorded frontier (SEARCH_RESUME, set by the v5
  // second pass) or records this attempt's frontier (SEARCH_RECORD_KEY,
  // set by the v5 first pass). With V5_A2 off this is the v4 phase1Find.
  let paths;
  if (SEARCH_RESUME) {
    const r = phase1Resume(SEARCH_RESUME.frontier, 12, mt, pt, ctx, 10, beamWidth);
    const merged = SEARCH_RESUME.paths.concat(r.paths);
    const byState = new Map();
    for (const p1 of merged) {
      const mid = cloneCube(att);
      applyPath(mid, p1);
      const k = midKey(mid);
      const prev = byState.get(k);
      if (!prev || p1.length < prev.length) byState.set(k, p1);
    }
    paths = Array.from(byState.values());
  } else if (V5_A2) {
    const init = beamInitState(att, pt);
    if (init.tw === 0 && init.fl === 0 && init.sl === SLICE_SOLVED) {
      paths = [[]];
    } else {
      const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx, POOL_MODE ? 30 : 10, beamWidth);
      paths = r.paths;
      if (SEARCH_RECORD_KEY) FRAME_P1.set(SEARCH_RECORD_KEY, { paths: r.paths, frontier: r.frontier });
    }
  } else {
    paths = phase1Find(att, 12, mt, pt, ctx, POOL_MODE ? 30 : 10, beamWidth);
  }
  const scored = paths.map((p1, idx) => {
    const mid = cloneCube(att);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    return { p1, mid, h2, total: p1.length + h2, idx,
      invFace: SHORT_FRAME ? SHORT_FRAME.invFace : undefined,
      inv: SHORT_FRAME ? SHORT_FRAME.inv : undefined,
      ax: SHORT_FRAME ? SHORT_FRAME.ax : undefined };
  });
  let pool;
  if (POOL_MODE) {
    const byState = new Map();
    for (const s of scored) {
      const k = midKey(s.mid);
      const prev = byState.get(k);
      if (!prev || s.p1.length < prev.p1.length) byState.set(k, s);
    }
    const uniq = Array.from(byState.values());
    uniq.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
    const perD1 = new Map();
    const sel = [];
    for (const s of uniq) {
      const d1 = s.p1.length;
      const n = perD1.get(d1) || 0;
      if (n < 3) { sel.push(s); perD1.set(d1, n + 1); }
      if (sel.length >= 10) break;
    }
    if (sel.length < 10) {
      const inSel = new Set(sel);
      for (const s of uniq) {
        if (sel.length >= 10) break;
        if (!inSel.has(s)) sel.push(s);
      }
    }
    sel.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
    pool = sel;
  } else {
    scored.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
    pool = scored;
  }
  // The three phase-2 passes live in tryPoolEntries (shared with the v5
  // pooled first pass); this call is byte-identical in behaviour to the
  // inline passes it replaces (same limits, same order, same SHORT_POOL
  // records, same early returns).
  return tryPoolEntries(pool, mt, pt, ctx, bestLen, target, false);
}

// Solve one cube. Two attempts (the cube itself and its inverse, whose
// inverted solution also solves the cube), aiming at a total of 20 moves;
// if nothing is found, a fallback pass accepts any solution (phase 2 up to
// its 18-move diameter). Returns { moves } or null. The beam width controls
// how wide the phase-1 search runs; tryInverse skips the inverse attempt
// (saving the budget for the phase-2 searches on hard cubes).
// Axis mode (experiment A): 0 = single axis (v1: U/D only, cube + inverse
// share one node budget, target 20 then 30); 1 = three axes, cube only;
// 2 = three axes, cube and inverse, interleaved per axis; 3 = three axes,
// cube and inverse, all cube attempts first. Modes 1-3 share one node
// budget across all attempts (no per-attempt quotas — a fixed quota can
// starve the very attempt that would solve a hard cube) in a single
// target-30 pass; searchAttempt's internal tight pass (h2+3) prefers
// short solutions and its loose pass is the fallback.
const AXIS_MODE_DEFAULT = 2; // REVERTED (round 2): mode 3 fails its bar (see NOTES) — median +6,557 < +10k, two groups drop >5k.
let AXIS_MODE = AXIS_MODE_DEFAULT; // let, not const: the v4 shortening stage runs one mode-3 re-solve and restores it.

function solveCube(cube, mt, pt, nodeBudget, beamWidth, tryInverse) {
  // Returns { moves, axis } or null; axis is the frame axis that produced
  // the best solution (0 = U/D, 1 = R/L, 2 = F/B), so the driver's second
  // pass can concentrate the budget there.
  let best = null;
  let bestAxis = -1;
  if (AXIS_MODE === 0) {
    // v1 behaviour, untouched: one shared budget for cube + inverse.
    const ctx = { nodes: 0, limit: nodeBudget };
    const attempts = tryInverse ? [cube, invertCube(cube)] : [cube];
    for (let a = 0; a < attempts.length; a++) {
      SHORT_FRAME = { invFace: null, inv: a === 1, ax: 0 };
      SEARCH_RECORD_KEY = a === 1 ? 1 : 0;
      const found = searchAttempt(attempts[a], mt, pt, ctx, best ? best.length : null, 20, beamWidth);
      if (found) {
        const total = (tryInverse && a === 1) ? invertPath(found) : found;
        if (!best || total.length < best.length) { best = total; bestAxis = 0; }
      }
      if (best && best.length <= 15) break;
      if (ctx.nodes >= ctx.limit) break;
    }
    if (!best) {
      for (let a = 0; a < attempts.length; a++) {
        SHORT_FRAME = { invFace: null, inv: a === 1, ax: 0 };
        SEARCH_RECORD_KEY = a === 1 ? 1 : 0;
        const found = searchAttempt(attempts[a], mt, pt, ctx, null, 30, beamWidth);
        if (found) {
          best = (tryInverse && a === 1) ? invertPath(found) : found;
          bestAxis = 0;
          break;
        }
        if (ctx.nodes >= ctx.limit) break;
      }
    }
    return best ? { moves: best, axis: bestAxis } : null;
  }
  // Modes 1/2/3: the v1 structure extended to more attempts — one shared
  // node budget, attempts in order, branch and bound against the best so
  // far. No per-attempt quotas: a fixed quota can starve the very attempt
  // that would solve a hard cube (i008 is only solved by its inverse
  // attempt with a large budget), and attempts normally stop on search
  // exhaustion well inside the budget, so the shared budget reaches the
  // later axes.
  //
  // One target-30 pass over all attempts (not v1's target-20 then
  // target-30): six attempts times two targets does not fit the budget —
  // the target-20 pass alone eats it and the target-30 pass never reaches
  // the inverse attempts, which is exactly how i008 was lost. The tight
  // pass inside searchAttempt (phase-2 limit = lower bound + 3) already
  // prefers short solutions; the loose pass up to 30 is only the fallback.
  //
  // Mode 2 interleaves cube/inverse per axis; mode 3 runs all three cube
  // attempts first, then the three inverse attempts, so the branch-and-
  // bound limit is already tight when the (expensive) inverse attempts
  // run and no axis starves.
  const useInv = (AXIS_MODE === 2 || AXIS_MODE === 3) && tryInverse;
  const list = [];
  if (AXIS_MODE === 3) {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      list.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
    }
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      list.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  } else {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      list.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
      if (useInv) list.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  }
  const ctx = { nodes: 0, limit: nodeBudget };
  for (let i = 0; i < list.length; i++) {
    if (ctx.nodes >= nodeBudget) break;
    SHORT_FRAME = { invFace: list[i].invFace, inv: list[i].inv, ax: list[i].ax };
    SEARCH_RECORD_KEY = list[i].ax * 2 + (list[i].inv ? 1 : 0);
    const found = searchAttempt(list[i].c, mt, pt, ctx, best ? best.length : null, 30, beamWidth);
    if (found) {
      let total = list[i].inv ? invertPath(found) : found;
      total = mapPathBack(total, list[i].invFace);
      if (!best || total.length < best.length) { best = total; bestAxis = list[i].ax; }
    }
    if (best && best.length <= 15) return { moves: best, axis: bestAxis };
  }
  return best ? { moves: best, axis: bestAxis } : null;
}

// v5 per-cube pool selection (round 4, A1). Input: all phase-1 candidates
// collected across the six frames (deduped by entry state). Output: up to
// 24 candidates in (d1+h2, d1) order — 12 by lowest (d1+h2), 8 by
// prefix-length tiers (best h2 per d1 tier, round-robin by d1 ascending),
// 4 from the least-covered frames (fewest selected first, then lowest
// total). The tier and frame slots exist because the trace showed the
// (d1+h2) ranking alone is a weak guide (h2 underestimates the true suffix
// by up to 7 moves on hard cubes), so the pool must keep diversity.
function selectPoolV5(cands) {
  const byState = new Map();
  for (const s of cands) {
    const k = midKey(s.mid);
    const prev = byState.get(k);
    if (!prev || s.p1.length < prev.p1.length ||
      (s.p1.length === prev.p1.length && s.h2 < prev.h2)) byState.set(k, s);
  }
  const uniq = Array.from(byState.values());
  uniq.sort((a, b) => ((a.p1.length + a.h2) - (b.p1.length + b.h2)) || (a.p1.length - b.p1.length));
  const sel = [];
  const inSel = new Set();
  for (const s of uniq) {
    if (sel.length >= 12) break;
    sel.push(s);
    inSel.add(s);
  }
  const byD1 = new Map();
  for (const s of uniq) {
    if (inSel.has(s)) continue;
    const d = s.p1.length;
    if (!byD1.has(d)) byD1.set(d, []);
    byD1.get(d).push(s);
  }
  const tiers = Array.from(byD1.keys()).sort((a, b) => a - b);
  let progressed = true;
  while (sel.length < 20 && progressed) {
    progressed = false;
    for (const d of tiers) {
      if (sel.length >= 20) break;
      const list = byD1.get(d);
      if (list && list.length) {
        const s = list.shift();
        sel.push(s);
        inSel.add(s);
        progressed = true;
      }
    }
  }
  const countByFrame = new Map();
  for (const s of sel) {
    const k = s.ax * 2 + (s.inv ? 1 : 0);
    countByFrame.set(k, (countByFrame.get(k) || 0) + 1);
  }
  const rest = uniq.filter((s) => !inSel.has(s));
  rest.sort((a, b) => {
    const ka = a.ax * 2 + (a.inv ? 1 : 0), kb = b.ax * 2 + (b.inv ? 1 : 0);
    return ((countByFrame.get(ka) || 0) - (countByFrame.get(kb) || 0)) ||
      ((a.p1.length + a.h2) - (b.p1.length + b.h2));
  });
  for (const s of rest) {
    if (sel.length >= 24) break;
    sel.push(s);
    inSel.add(s);
    const k = s.ax * 2 + (s.inv ? 1 : 0);
    countByFrame.set(k, (countByFrame.get(k) || 0) + 1);
  }
  sel.sort((a, b) => ((a.p1.length + a.h2) - (b.p1.length + b.h2)) || (a.p1.length - b.p1.length));
  return sel;
}

// v5 first pass (round 4): probe (A3) -> layered beam collection (A2) ->
// per-cube pool (A1) -> pooled phase-2. Returns {moves, axis} or null.
// FRAME_P1 is filled per frame ({paths, frontier}) for the second-pass
// resume. axisMode 2 = interleaved cube/inverse per axis (v4 order);
// axisMode 3 = all cube attempts first (used by the mode-3 re-solve, which
// keeps the v4 solveCube path — this function is only called with mode 2
// from the base solve; mode 3 is listed here so the order is explicit).
// Round-robin a pool across frames (ax, inv): each frame's entries stay
// sorted by (d1+h2), but the try order interleaves them — best of frame 0,
// best of frame 1, ..., second-best of frame 0, ... — so no frame's
// candidates are starved by another frame's optimistic h2 entries.
function orderPoolRoundRobin(pool) {
  const groups = new Map();
  for (const s of pool) {
    const k = s.ax * 2 + (s.inv ? 1 : 0);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  for (const g of groups.values()) g.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
  const out = [];
  let idx = 0, added = true;
  while (added) {
    added = false;
    for (const g of groups.values()) {
      if (idx < g.length) { out.push(g[idx]); added = true; }
    }
    idx++;
  }
  return out;
}

function solveCubeV5First(cube, mt, pt, nodeBudget, axisMode) {
  const frames = [];
  if (axisMode === 3) {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
    }
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  } else {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
      frames.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  }
  const ctx = { nodes: 0, limit: nodeBudget };
  const BEAM1 = V5_A2 ? V5_BEAM1 : 2000;
  const MAXP1 = V5_A1 ? 24 : 10;
  function scorePath(fr, p1) {
    const mid = cloneCube(fr.c);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    return { p1, mid, h2, total: p1.length + h2, invFace: fr.invFace, inv: fr.inv, ax: fr.ax };
  }
  // (A3) Probe: narrow-beam phase-1 on every frame, each capped at 5% of
  // the first-pass budget. Quality = best (d1+h2) found, or Infinity.
  // Dead frames (no path in the probe) are skipped; the rest are ordered
  // by quality for the full collection. If the probe finds nothing
  // anywhere, the full order is kept (the wider beam may still find paths).
  let order = frames.map((fr, i) => i);
  if (V5_A3) {
    const probeCap = Math.max(20000, Math.floor(nodeBudget * 0.05));
    const quality = new Map();
    for (let i = 0; i < frames.length; i++) {
      const fr = frames[i];
      const saved = ctx.limit;
      ctx.limit = Math.min(ctx.limit, ctx.nodes + probeCap);
      let bestTotal = Infinity;
      if (V5_A2) {
        const init = beamInitState(fr.c, pt);
        if (init.tw === 0 && init.fl === 0 && init.sl === SLICE_SOLVED) {
          bestTotal = 0;
        } else {
          const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx, 8, 512);
          for (const p of r.paths) {
            const t = scorePath(fr, p).total;
            if (t < bestTotal) bestTotal = t;
          }
        }
      } else {
        const paths = phase1Find(fr.c, 12, mt, pt, ctx, 8, 512);
        for (const p of paths) {
          const t = scorePath(fr, p).total;
          if (t < bestTotal) bestTotal = t;
        }
      }
      ctx.limit = saved;
      quality.set(i, bestTotal);
    }
    const live = frames.map((fr, i) => i).filter((i) => quality.get(i) !== Infinity)
      .sort((a, b) => quality.get(a) - quality.get(b));
    if (live.length > 0) order = live;
  }
  // Full phase-1 collection on the live frames, in quality order.
  const cands = [];
  for (const i of order) {
    if (ctx.nodes >= ctx.limit) break;
    const fr = frames[i];
    SHORT_FRAME = { invFace: fr.invFace, inv: fr.inv, ax: fr.ax };
    let paths;
    if (V5_A2 && V5_BEAM_IMPL) {
      const init = beamInitState(fr.c, pt);
      if (init.tw === 0 && init.fl === 0 && init.sl === SLICE_SOLVED) {
        paths = [[]];
        FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths, frontier: new Map() });
      } else {
        const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx, MAXP1, BEAM1);
        paths = r.paths;
        FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths: r.paths, frontier: r.frontier });
      }
    } else {
      paths = phase1Find(fr.c, 12, mt, pt, ctx, MAXP1, BEAM1);
      FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths, frontier: null });
    }
    for (const p1 of paths) cands.push(scorePath(fr, p1));
  }
  if (cands.length === 0) return null;
  let pool;
  if (V5_A1) {
    pool = selectPoolV5(cands);
  } else {
    // v4-style pool: per-frame first-10 by collection order, merged across
    // frames and sorted by (d1+h2) for the pooled phase-2. (The v4
    // sequential frame order is not reproduced here — see solveBaseCube,
    // which falls back to solveCube when V5_A1 is off and the ablation
    // needs the exact v4 first pass.)
    const perFrame = new Map();
    for (const s of cands) {
      const k = s.ax * 2 + (s.inv ? 1 : 0);
      if (!perFrame.has(k)) perFrame.set(k, []);
      if (perFrame.get(k).length < 10) perFrame.get(k).push(s);
    }
    pool = [];
    for (const list of perFrame.values()) pool.push(...list);
    pool.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
  }
  if (V5_RR) pool = orderPoolRoundRobin(pool);
  LAST_POOL_WINNER = null;
  const found = tryPoolEntries(pool, mt, pt, ctx, null, 30, true);
  if (!found) return null;
  return { moves: found, axis: LAST_POOL_WINNER ? LAST_POOL_WINNER.ax : -1 };
}

// Round 6 step 2: interleaved first pass. Same frame setup, A3 probe and
// phase-1 collection as v5, but phase-2 work is interleaved with candidate
// generation instead of waiting for the whole 60-entry pool: after each
// frame's collection the new candidates join an active pool (at most 24
// tasks: 16 by d1+h2, 8 reserved for other competitive frames / prefix
// lengths) and get a phase-2 batch. Phase 2 is split in two, both driven
// by the resumable phase2Task (a batch cap without resume was measured
// -9,175 in round 1 and rejected, so every capped task is resumed, never
// abandoned):
//   Phase A (tight): limit2 = min(best-1-d1, h2+3, 18), the v5 tight pass,
//     but round-robined in ~50k-node slices per entry with resume.
//   Phase B (deepening): for entries that can still beat the best
//     (d1+h2 < best, or all entries when nothing is found yet),
//     limit2 = min(best-1-d1, 18) — the depth v5's loose pass would use,
//     but per entry and interleaved, instead of only when nothing was
//     found. This is the fix for 403 i001: its best entry (d1=9, h2=5,
//     total 14) needs a suffix of ~11, which v5's tight (8) and deep (9)
//     passes can never reach and whose loose pass never runs once a
//     23 exists. Dedup key = full entry state + last phase-1 move (the
//     boundary context: normalizePath merges the boundary pair, so the
//     last p1 move affects the final length even with BOUNDARY_MODE 0).
// d1+h2 orders only; it is never a hard prune. Side effects match
// tryPoolEntries: every found (entry, p2) feeds SHORT_POOL for the ID
// stage, and LAST_POOL_WINNER tracks the best entry (second-pass axis).
const V6_P2_BATCH = 50000; // phase-2 nodes per task per sweep
const V6_INTERLEAVE = process.env.V6_INTERLEAVE_OFF === '1' ? 0 : 1;

function solveCubeV6First(cube, mt, pt, nodeBudget, axisMode) {
  const frames = [];
  if (axisMode === 3) {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
    }
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  } else {
    for (let ax = 0; ax < 3; ax++) {
      const rc = conjugateCube(cube, ax);
      frames.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
      frames.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
    }
  }
  const ctx = { nodes: 0, limit: nodeBudget };
  const BEAM1 = V5_A2 ? V5_BEAM1 : 2000;
  const MAXP1 = V5_A1 ? 24 : 10;
  function scorePath(fr, p1) {
    const mid = cloneCube(fr.c);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    return { p1, mid, h2, total: p1.length + h2, invFace: fr.invFace, inv: fr.inv, ax: fr.ax };
  }
  // (A3) Probe: identical to v5 — narrow-beam phase-1 on every frame,
  // each capped at 5% of the first-pass budget; dead frames skipped, the
  // rest ordered by best (d1+h2) found.
  let order = frames.map((fr, i) => i);
  if (V5_A3) {
    const probeCap = Math.max(20000, Math.floor(nodeBudget * 0.05));
    const quality = new Map();
    for (let i = 0; i < frames.length; i++) {
      const fr = frames[i];
      const saved = ctx.limit;
      ctx.limit = Math.min(ctx.limit, ctx.nodes + probeCap);
      let bestTotal = Infinity;
      if (V5_A2) {
        const init = beamInitState(fr.c, pt);
        if (init.tw === 0 && init.fl === 0 && init.sl === SLICE_SOLVED) {
          bestTotal = 0;
        } else {
          const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx, 8, 512);
          for (const p of r.paths) {
            const t = scorePath(fr, p).total;
            if (t < bestTotal) bestTotal = t;
          }
        }
      } else {
        const paths = phase1Find(fr.c, 12, mt, pt, ctx, 8, 512);
        for (const p of paths) {
          const t = scorePath(fr, p).total;
          if (t < bestTotal) bestTotal = t;
        }
      }
      ctx.limit = saved;
      quality.set(i, bestTotal);
    }
    const live = frames.map((fr, i) => i).filter((i) => quality.get(i) !== Infinity)
      .sort((a, b) => quality.get(a) - quality.get(b));
    if (live.length > 0) order = live;
  }
  // Active pool: at most 24 entries. Each entry carries its phase-2
  // tasks (taskA = tight pass, taskB = deepening pass) and their state.
  let active = [];
  let best = null;
  function entryKey(s) {
    const lastM = s.p1.length ? s.p1[s.p1.length - 1] : -1;
    return midKey(s.mid) + '|' + lastM;
  }
  function mergeCandidates(newCands) {
    // Dedup by (entry state, last p1 move); keep the shortest d1 per key
    // (same phase-2 tree, shorter prefix dominates), tie -> smaller h2.
    const byKey = new Map();
    for (const s of active) {
      const k = entryKey(s);
      const prev = byKey.get(k);
      if (!prev || s.p1.length < prev.p1.length ||
        (s.p1.length === prev.p1.length && s.h2 < prev.h2)) byKey.set(k, s);
    }
    for (const s of newCands) {
      const k = entryKey(s);
      const prev = byKey.get(k);
      if (!prev || s.p1.length < prev.p1.length ||
        (s.p1.length === prev.p1.length && s.h2 < prev.h2)) {
        // A fresh candidate replaces a deduped entry only if the old one
        // has no live task; a live task keeps its entry (never abandon
        // paid phase-2 work by dropping its entry).
        if (!prev || (!prev.taskA && !prev.taskB) || prev.doneA && prev.doneB) byKey.set(k, s);
      }
    }
    const all = Array.from(byKey.values());
    // Entries with a live (unfinished) task are never dropped.
    const live = all.filter((s) => (s.taskA && !s.doneA) || (s.taskB && !s.doneB));
    const rest = all.filter((s) => !live.includes(s));
    rest.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
    // 24 active tasks: 16 ranked by total, 8 diversity. Live tasks count
    // against the 24 (they are already-paid work and take priority).
    const slots = Math.max(0, 24 - live.length);
    const rankedCount = Math.min(16, slots);
    const rankedSet = rest.slice(0, rankedCount);
    const divPool = rest.slice(rankedCount);
    const frameCount = new Map();
    const d1Set = new Set();
    for (const s of [...live, ...rankedSet]) {
      const k = s.ax * 2 + (s.inv ? 1 : 0);
      frameCount.set(k, (frameCount.get(k) || 0) + 1);
      d1Set.add(s.p1.length);
    }
    divPool.sort((a, b) => {
      const ka = a.ax * 2 + (a.inv ? 1 : 0), kb = b.ax * 2 + (b.inv ? 1 : 0);
      const fa = frameCount.get(ka) || 0, fb = frameCount.get(kb) || 0;
      const da = d1Set.has(a.p1.length) ? 1 : 0, db = d1Set.has(b.p1.length) ? 1 : 0;
      return (fa - fb) || (da - db) || (a.total - b.total);
    });
    const diversity = divPool.slice(0, Math.max(0, slots - rankedCount));
    active = [...live, ...rankedSet, ...diversity];
    active.sort((a, b) => (a.total - b.total) || (a.p1.length - b.p1.length));
  }
  function pushShort(s, p2) {
    SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length,
      invFace: s.invFace, inv: s.inv, ax: s.ax });
  }
  function acceptFound(s, p2) {
    pushShort(s, p2);
    let total = s.p1.concat(p2);
    total = mapPoolEntry(s, total);
    if (!best || total.length < best.length) { best = total; LAST_POOL_WINNER = s; }
  }
  // One sweep of a phase over the active pool, in total order. phase is
  // 'A' (tight, limit2 = min(best-1-d1, h2+3)) or 'B' (deepening,
  // limit2 = min(best-1-d1, 18) for entries that can still improve).
  // Each unfinished entry gets one V6_P2_BATCH slice (resumed, never
  // re-run). Returns nodes used by this sweep.
  function sweep(phase) {
    const before = ctx.nodes;
    for (const s of active) {
      if (ctx.nodes >= ctx.limit) break;
      if (best && best.length <= 15) break;
      const doneKey = phase === 'A' ? 'doneA' : 'doneB';
      const taskKey = phase === 'A' ? 'taskA' : 'taskB';
      if (s[doneKey]) continue;
      const curBest = best ? best.length : null;
      let limit2;
      if (phase === 'A') {
        limit2 = (curBest !== null ? curBest - 1 : 30) - s.p1.length;
        if (limit2 > s.h2 + 3) limit2 = s.h2 + 3;
      } else {
        // Deepening only for entries that can still beat the best; when
        // nothing is found yet this is the loose pass for every entry.
        if (curBest !== null && s.p1.length + s.h2 >= curBest) { s.doneB = true; continue; }
        limit2 = (curBest !== null ? curBest - 1 : 30) - s.p1.length;
      }
      if (limit2 > 18) limit2 = 18;
      if (limit2 < s.h2) { s[doneKey] = true; continue; }
      if (!s[taskKey]) {
        const lastM = s.p1[s.p1.length - 1];
        s[taskKey] = phase2Task(s.mid, limit2, mt, pt,
          lastM === undefined ? -1 : (lastM / 3) | 0, lastM === undefined ? 0 : lastM % 3);
      }
      const res = phase2Step(s[taskKey], ctx, V6_P2_BATCH);
      if (process.env.V6_DIAG2) {
        console.error(`V6SWEEP ${process.env.V6_CUBE || '?'} phase=${phase} ax=${s.ax} inv=${s.inv} d1=${s.p1.length} h2=${s.h2} total=${s.total} lim2=${limit2} status=${res.status} nodes=${res.nodes} ctxNodes=${ctx.nodes} best=${best ? best.length : 'null'}`);
      }
      if (res.status === 'found') {
        acceptFound(s, res.path);
        s[doneKey] = true;
      } else if (res.status === 'exhausted') {
        s[doneKey] = true;
      }
      // 'capped' -> parked; the task (stack + tt) is kept and resumed
      // on the next sweep of this phase.
    }
    return ctx.nodes - before;
  }
  function allDone(phase) {
    const k = phase === 'A' ? 'doneA' : 'doneB';
    return active.every((s) => s[k]);
  }
  LAST_POOL_WINNER = null;
  // Full phase-1 collection on the live frames, in quality order, with a
  // Phase-A sweep after each frame's batch of candidates.
  for (const i of order) {
    if (ctx.nodes >= ctx.limit) break;
    if (best && best.length <= 15) break;
    const fr = frames[i];
    SHORT_FRAME = { invFace: fr.invFace, inv: fr.inv, ax: fr.ax };
    let paths;
    if (V5_A2 && V5_BEAM_IMPL) {
      const init = beamInitState(fr.c, pt);
      if (init.tw === 0 && init.fl === 0 && init.sl === SLICE_SOLVED) {
        paths = [[]];
        FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths, frontier: new Map() });
      } else {
        const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx, MAXP1, BEAM1);
        paths = r.paths;
        FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths: r.paths, frontier: r.frontier });
      }
    } else {
      paths = phase1Find(fr.c, 12, mt, pt, ctx, MAXP1, BEAM1);
      FRAME_P1.set(fr.ax * 2 + (fr.inv ? 1 : 0), { paths, frontier: null });
    }
    const newCands = [];
    for (const p1 of paths) newCands.push(scorePath(fr, p1));
    if (newCands.length > 0) {
      mergeCandidates(newCands);
      sweep('A');
    }
  }
  if (active.length === 0) return null;
  // Phase-A completion: resume capped tight tasks until all resolve or
  // the budget is spent.
  let guard = 0;
  while (!allDone('A') && ctx.nodes < ctx.limit && !(best && best.length <= 15) && guard++ < 100) {
    if (sweep('A') === 0) break;
  }
  // Phase-B deepening: round-robin over entries that can still beat the
  // best, at the loose depth, with resume.
  guard = 0;
  while (ctx.nodes < ctx.limit && !(best && best.length <= 15) && guard++ < 200) {
    const used = sweep('B');
    if (used === 0) break;
    if (allDone('B')) break;
  }
  if (!best) return null;
  // poolAxis: the axis of the active entry with the smallest (d1+h2).
  // The second pass concentrates on the most promising axis; the
  // winner's axis can mislead (403 i001: the winner is ax0 with a 23,
  // but the best entry is ax1 with total 14, and only ax1's second pass
  // + ID recovers the 20). When the winner and the best entry agree
  // (the usual case) this changes nothing.
  let poolAxis = LAST_POOL_WINNER ? LAST_POOL_WINNER.ax : -1;
  let bestTotal = Infinity;
  for (const s of active) {
    if (s.total < bestTotal) { bestTotal = s.total; poolAxis = s.ax; }
  }
  return { moves: best, axis: LAST_POOL_WINNER ? LAST_POOL_WINNER.ax : -1, poolAxis };
}

// One axis, cube only, full budget: the concentrated second pass. The
// quota split of solveCube can starve a hard cube (no attempt gets enough
// nodes to find anything); this guarantees the best axis (or the default
// U/D axis when nothing was found) gets the whole budget, exactly as v1's
// second pass did.
function solveCubeAxis(cube, mt, pt, nodeBudget, beamWidth, ax, resume) {
  const ctx = { nodes: 0, limit: nodeBudget };
  const att = conjugateCube(cube, ax);
  let best = null;
  SHORT_FRAME = { invFace: ROTATIONS[ax].invFace, inv: false, ax };
  SEARCH_RECORD_KEY = null; // the second pass must not overwrite the first pass's frontier record
  if (resume) SEARCH_RESUME = resume;
  const found = searchAttempt(att, mt, pt, ctx, null, 20, beamWidth);
  SEARCH_RESUME = null;
  if (found) best = mapPathBack(found, ROTATIONS[ax].invFace);
  if (!best) {
    SHORT_FRAME = { invFace: ROTATIONS[ax].invFace, inv: false, ax };
    SEARCH_RECORD_KEY = null;
    const found2 = searchAttempt(att, mt, pt, ctx, null, 30, beamWidth);
    if (found2) best = mapPathBack(found2, ROTATIONS[ax].invFace);
  }
  return best;
}

// Rescue pass (round 2, experiment 3, phase A): for cubes the main flow
// could not solve at all. The main flow's phase-1 beam (2000) misses paths
// the wider beam finds: on holdout-103 i002 the beam-2000 search finds a
// phase-1 path on only 2 of 6 frames (and the second pass, beam 10000 on one
// axis only, finds none on axis 0), while beam 10000 finds paths on 5 of 6
// frames at depth 12. So the rescue re-runs the six frames with the wide
// beam (10000) and a fresh node budget, keeping the best solution. It stops
// early once a solution of 18 moves or fewer is found: for a rescue, any
// solution is worth ~450-590 points against 0, and chasing shorter ones is
// a poor use of the shared wall budget. Phase B (deepening the most
// promising candidates when the tight phase-2 pass finds nothing) is a
// separate step, added only if phase A alone leaves cubes unsolved.
const RESCUE_NODES = 12000000;
const RESCUE_BEAM = 10000;

function rescueCube(cube, mt, pt) {
  const list = [];
  for (let ax = 0; ax < 3; ax++) {
    const rc = conjugateCube(cube, ax);
    list.push({ c: rc, invFace: ROTATIONS[ax].invFace, inv: false, ax });
    list.push({ c: invertCube(rc), invFace: ROTATIONS[ax].invFace, inv: true, ax });
  }
  const ctx = { nodes: 0, limit: RESCUE_NODES };
  let best = null;
  for (let i = 0; i < list.length; i++) {
    if (ctx.nodes >= ctx.limit) break;
    SHORT_FRAME = { invFace: list[i].invFace, inv: list[i].inv, ax: list[i].ax };
    SEARCH_RECORD_KEY = null;
    const found = searchAttempt(list[i].c, mt, pt, ctx, best ? best.length : null, 30, RESCUE_BEAM);
    if (found) {
      let total = list[i].inv ? invertPath(found) : found;
      total = mapPathBack(total, list[i].invFace);
      if (!best || total.length < best.length) best = total;
    }
    if (best && best.length <= 18) break;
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
// Experiment 2 (round 2): node-budget scaling. BUDGET_SCALE multiplies the
// per-cube budget (first pass and the second pass's 2x multiplier); the
// rescue's own budget is untouched. 1.0 = v2 baseline.
const BUDGET_SCALE = 1.30;
const NODES_PER_CUBE = Math.round(2000000 * BUDGET_SCALE);

function pathText(moves) {
  return moves && moves.length > 0 ? moves.map((m) => MOVE_NAME[m]).join(' ') : '';
}

// ---------------------------------------------------------------------------
// v4 shortening stage (round 3). Order: (e) skip rule in solveBaseCube,
// (b) iterative deepening on the frozen pool, (d) inverse second pass,
// (c) mode-3 full re-solve as last resort. Every stage is decided by
// deterministic node budgets only — never by wall clock — so two cold
// starts produce byte-identical output.
// ---------------------------------------------------------------------------

// (b) Iterative deepening on one entry state: try phase-2 depths h2,
// h2+1, ... and return the first (shortest) path found. The main search's
// single DFS returns the FIRST suffix it finds (often 3-5 over the lower
// bound, and on loose-pass candidates up to 18); iterative deepening
// finds the true shortest suffix, and on candidates the tight pass
// skipped it finds suffixes the single DFS missed entirely (it burns its
// node budget diving deep, while a shallow depth-first search either
// finds a solution quickly or proves none exists cheaply). Boundary is
// (-1, 0), exactly as the diagnostic that measured this lever.
const ID_CAP = 400000; // node cap per depth level
const ID_MAX_TESTS = 8; // pool candidates tested per cube
const ID_CUBE_LIMIT = 2000000; // total ID node budget per cube (safety valve)
function idFind(mid, h2, maxLen, mt, pt, budget) {
  for (let d = h2; d < maxLen; d++) {
    const room = budget.limit - budget.used;
    if (room <= 0) return { path: null, capped: true };
    const ctx = { nodes: 0, limit: Math.min(ID_CAP, room) };
    const r = phase2Find(mid, d, mt, pt, ctx, -1, 0);
    budget.used += ctx.nodes;
    if (r) return { path: r, capped: false };
    if (ctx.nodes >= ctx.limit) return { path: null, capped: true };
  }
  return { path: null, capped: false };
}

// Reconstruct the full solution for a pool entry with an ID-shortened
// suffix, mapping it back from the attempt frame exactly as solveCube does.
function poolSolution(entry, p2) {
  let full = entry.p1.concat(p2);
  if (entry.inv) full = invertPath(full);
  if (entry.invFace !== null && entry.invFace !== undefined) full = mapPathBack(full, entry.invFace);
  return full;
}

function shortenByID(cube, best, mt, pt) {
  // Returns the shortest solution found (normalized), or `best` unchanged.
  // Only candidates whose lower bound (d1+h2) beats the current best can
  // help; test at most ID_MAX_TESTS of them, best-first, within the
  // per-cube ID node budget. Every candidate is replay-verified before it
  // replaces the best.
  const seen = new Set();
  const cands = [];
  for (const e of SHORT_POOL) {
    const k = midKey(e.mid);
    if (seen.has(k)) continue;
    seen.add(k);
    cands.push(e);
  }
  cands.sort((a, b) => ((a.p1.length + a.h2) - (b.p1.length + b.h2)) || ((a.p1.length + a.p2len) - (b.p1.length + b.p2len)));
  const budget = { used: 0, limit: ID_CUBE_LIMIT };
  let cur = best;
  let tested = 0;
  for (const e of cands) {
    if (tested >= ID_MAX_TESTS) break;
    if (e.p1.length + e.h2 >= cur.length) continue;
    if (budget.used >= budget.limit) break;
    tested++;
    const r = idFind(e.mid, e.h2, e.p2len, mt, pt, budget);
    if (!r.path) continue;
    const cand = normalizePath(poolSolution(e, r.path));
    if (cand.length >= cur.length) continue;
    const chk = cloneCube(cube);
    applyPath(chk, cand);
    if (!isSolved(chk)) continue;
    cur = cand;
  }
  return cur;
}

// Base solve: first pass + concentrated second pass + rescue. Returns
// { moves, axis } (raw, unnormalized) or null. useV5 selects the v5 first
// pass (solveCubeV5First, A1/A2/A3) and the frontier-resume second pass;
// the mode-3 re-solve calls this with useV5=false and keeps the v4 path.
function solveBaseCube(cube, mt, pt, useV5) {
  FRAME_P1.clear();
  SEARCH_RESUME = null;
  SEARCH_RECORD_KEY = null;
  let best = null;
  let bestAxis = -1;
  let first = null;
  if (useV5 && (V5_A1 || V5_A2)) {
    first = V6_INTERLEAVE
      ? solveCubeV6First(cube, mt, pt, NODES_PER_CUBE, AXIS_MODE)
      : solveCubeV5First(cube, mt, pt, NODES_PER_CUBE, AXIS_MODE);
  } else {
    first = solveCube(cube, mt, pt, NODES_PER_CUBE, 2000, true);
  }
  if (first) { best = first.moves; bestAxis = first.axis; }
  if (V5_DBG) console.error('DBG first=' + (first ? first.moves.length : 'null') + ' axis=' + (first ? first.axis : -1));
  if (!best || best.length > 22) {
    // (e) Skip rule: a first-pass answer of 22 or fewer skips the
    // concentrated second pass — it improves short cubes only rarely
    // (1 cube in 60 tuning cubes: holdout-101 i007, 21 -> 19) while
    // costing ~60% of the wall. The second pass still runs for unsolved
    // cubes and for first-pass answers of 23 or more.
    let second = null;
    // Second-pass axis: the interleaved first pass returns poolAxis (the
    // axis of the best (d1+h2) entry); use it when present, else the
    // winner's axis (v5 behaviour). The resume record follows the same axis.
    const secondAxis = (first && first.poolAxis !== undefined && first.poolAxis >= 0)
      ? first.poolAxis : (first ? first.axis : 0);
    if (useV5 && V5_A2) {
      // A2 resume: the second pass expands the first pass's unexpanded
      // frontier tier (768 -> 1536 total) on the best axis instead of a
      // fresh wide beam.
      const rec = FRAME_P1.get(secondAxis * 2);
      second = solveCubeAxis(cube, mt, pt, NODES_PER_CUBE * V5_SECOND_MULT, V5_RESUME ? 768 : 10000,
        secondAxis, V5_RESUME && rec && rec.frontier ? rec : null);
    } else {
      second = solveCubeAxis(cube, mt, pt, NODES_PER_CUBE * V5_SECOND_MULT, 10000, secondAxis);
    }
    if (second && (!best || second.length < best.length)) best = second;
  }
  if (!best) {
    // Rescue pass for cubes nothing else could solve: wide beam over all
    // six frames with a fresh budget (see rescueCube).
    const rescued = rescueCube(cube, mt, pt);
    if (rescued) best = rescued;
  }
  if (!best) return null;
  return { moves: best, axis: bestAxis };
}

function solveOne(facelet, mt, pt) {
  let cube;
  try {
    cube = fromFacelet(facelet.trim());
  } catch {
    return null;
  }
  SHORT_POOL.length = 0;
  const base = solveBaseCube(cube, mt, pt, true);
  if (!base) return null;
  let best = normalizePath(base.moves);
  const bestAxis = base.axis;
  // Shortening stage (round 3). Only long answers enter the queue; the
  // ID stage takes 23-move cubes too (its cost is small and a 23 -> 22
  // is still worth ~2.8k per group), while the expensive stages take
  // 24-move cubes only. (d) runs whenever the cube is still long, except
  // when (b) already mined substantial slack (improved by 2+): in that
  // case the pool's slack is spent and the inverse frame has never added
  // anything in the tuning data. But a 1-move ID improvement does not
  // block (d): 105 i010 goes ID 25 -> 24 while (d) finds 23, so (d)
  // still runs then. (c) runs only when (b) found slack (idImproved):
  // every measured (c) winner had an ID improvement, and (c) is the
  // most expensive stage, so it only fires where the pool has shown give.
  let idImproved = false;
  let idGain = 0;
  if (best.length >= 23) {
    // (b) Iterative deepening on the frozen pool (cheap, runs first).
    const beforeId = best.length;
    best = shortenByID(cube, best, mt, pt);
    idGain = beforeId - best.length;
    idImproved = idGain > 0;
  }
  if (best.length >= 24 && (V5_D_GATE || !idImproved || idGain <= 1)) {
    // (d) Inverse concentrated second pass, same 2x budget as the
    // forward second pass, on the best axis.
    const inv = invertCube(cube);
    const rInv = solveCubeAxis(inv, mt, pt, NODES_PER_CUBE * 2, 10000, bestAxis >= 0 ? bestAxis : 0);
    if (rInv) {
      const cand = normalizePath(invertPath(rInv));
      const chk = cloneCube(cube);
      applyPath(chk, cand);
      if (isSolved(chk) && cand.length < best.length) best = cand;
    }
  }
  if (best.length >= 24 && idImproved) {
    // (c) Mode-3 full re-solve, last resort: its standalone value is
    // mostly subsumed by (b)+(d), so it only fires when (b) found slack
    // and the cube is still long. (Measured: mode 3 alone fails its bar
    // — median +2,620 < +8,000 — so it is a last resort here, not a
    // main lever.)
    const saved = AXIS_MODE;
    AXIS_MODE = 3;
    const m3 = solveBaseCube(cube, mt, pt, false);
    AXIS_MODE = saved;
    if (m3 && m3.moves.length < best.length) {
      const cand = normalizePath(m3.moves);
      const chk = cloneCube(cube);
      applyPath(chk, cand);
      if (isSolved(chk)) best = cand;
    }
  }
  // Normalize the answer (same-face merge at the phase boundary), then
  // prove it: replay it on the parsed cube. A wrong answer scores nothing
  // and is worse than an empty one, so only keep a verified solve.
  best = normalizePath(best);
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
    V6_P1_EXPAND = 0;
    try {
      const facelet = readFileSync(inFile, 'utf8');
      moves = solveOne(facelet, mt, pt);
    } catch {
      moves = null;
    }
    if (process.env.V6_DIAG === '1') console.error('V6DIAG ' + id + ' p1expand=' + V6_P1_EXPAND + ' moves=' + (moves ? moves.length : 'null'));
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
  // v6 A4 joint table verification: build stats, solved value, and a FULL
  // single-step consistency + admissibility check over all 1,082,565 states.
  if (V6_A4 && pt.twistSliceP) {
    const js = V6_A4_STATS;
    console.log('joint twistSlice: size ' + pt.twistSliceP.length + ', unvisited ' + js.unvisited + ', maxDepth ' + js.maxDepth + ', buildMs ' + js.buildMs + ', reached ' + js.reached);
    assert(pt.twistSliceP[494] === 0, 'joint solved value is 0');
    assert(js.maxDepth < 255, 'joint maxDepth < 255, got ' + js.maxDepth);
    let bad = 0;
    for (let tw = 0; tw < 2187; tw++) {
      for (let sl = 0; sl < 495; sl++) {
        const v = pt.twistSliceP[tw * 495 + sl];
        if (v === 255) continue;
        if (v < Math.max(pt.twistP[tw], pt.sliceP[sl])) { bad++; continue; }
        for (let m = 0; m < 18; m++) {
          const nv = pt.twistSliceP[mt.twistM[tw * 18 + m] * 495 + mt.sliceM[sl * 18 + m]];
          if (nv !== 255 && Math.abs(nv - v) > 1) bad++;
        }
      }
    }
    console.log('joint consistency violations: ' + bad);
    assert(bad === 0, 'joint table single-step consistency + admissibility');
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
  const solRes = solveCube(scrambled, mt, pt, NODES_PER_CUBE, 2000, true);
  const solution = solRes ? solRes.moves : null;
  assert(solution !== null, 'scramble is solved');
  const check = cloneCube(scrambled);
  applyPath(check, solution);
  assert(isSolved(check), 'solution replays to solved');
  // Conjugation into another axis frame: conjugating the state (not
  // rotating it) keeps the state valid, and a solution found there maps
  // back through R^-1. Sanity: conjugating a U quarter turn by the
  // z rotation gives an L quarter turn, and conjugating by the inverse
  // rotation returns the cube.
  const uMove = applyMove(solvedCube(), 0);
  const conjU = conjugateCube(uMove, 1);
  const lMove = applyMove(solvedCube(), 12);
  assert(cubesEqual(conjU, lMove), 'conjugating U by the z rotation gives L');
  for (let ax = 1; ax < 3; ax++) {
    assert(cubesEqual(composeStates(ROT_CUBIE[ax], ROT_CUBIE_INV[ax]), solvedCube()),
      'rotation composed with its inverse is solved, axis ' + ax);
    const cStar = conjugateCube(scrambled, ax);
    assert(isValidCube(cStar), 'conjugated cube is a valid cube state, axis ' + ax);
    assert(cubesEqual(unconjugateCube(cStar, ax), scrambled), 'conjugation round-trips, axis ' + ax);
    // Direct check of the conjugation: conjugating the known solution of
    // the original cube by R must solve the conjugated cube.
    const conjSol = solution.map((m) => ROTATIONS[ax].faceImage[(m / 3) | 0] * 3 + (m % 3));
    const chkC = cloneCube(cStar);
    applyPath(chkC, conjSol);
    assert(isSolved(chkC), 'conjugated solution solves the conjugated cube, axis ' + ax);
    // Validate the mapping through the real driver path: solve the
    // conjugated cube end to end (first pass + concentrated second pass),
    // map the answer back, and replay it on the original cube.
    const rs = solveOne(toFacelet(cStar), mt, pt);
    assert(rs !== null, 'conjugated scramble is solved, axis ' + ax);
    const back = mapPathBack(rs, ROTATIONS[ax].invFace);
    const chk2 = cloneCube(scrambled);
    applyPath(chk2, back);
    assert(isSolved(chk2), 'mapped-back solution solves the original cube, axis ' + ax);
    console.log('axis ' + ax + ' conjugated scramble solved in ' + rs.length + ' moves (mapped back ' + back.length + ')');
  }
  console.log('scramble solved in ' + solution.length + ' moves: ' + pathText(solution));
  assert(solution.length <= 26, 'scramble solution is short, got ' + solution.length);
  console.log('SELFTEST OK');
}

function taskVerify() {
  // Round 6 step 2: verify the resumable phase-2 task against the recursive
  // phase2Find. For each test (mid, limit2): the recursive version and the
  // task version (stepped in small slices, exercising resume after every
  // few nodes) must return the same path (or both null) and consume the
  // same number of nodes. Also verifies the budget-hit case: when the
  // shared ctx limit binds, the recursive version returns null with
  // nodes == limit and the task ends 'capped' with the same node count.
  const mt = buildMoveTables();
  const pt = buildPruneTables(mt);
  let seed = 1234567;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const cubes = [];
  for (let c = 0; c < 3; c++) {
    const cube = solvedCube();
    let lastFace = -1;
    for (let i = 0; i < 20; i++) {
      let m;
      do { m = (rnd() * 18) | 0; } while (((m / 3) | 0) === lastFace);
      lastFace = (m / 3) | 0;
      applyMove(cube, m);
    }
    cubes.push(cube);
  }
  let tested = 0, found = 0, exhausted = 0, budgetHit = 0;
  for (const cube of cubes) {
    for (let ax = 0; ax < 3; ax++) {
      for (const inv of [false, true]) {
        const rc = conjugateCube(cube, ax);
        const att = inv ? invertCube(rc) : rc;
        const ctx1 = { nodes: 0, limit: 2000000 };
        const init = beamInitState(att, pt);
        const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx1, 4, 512);
        for (const p1 of r.paths) {
          const mid = cloneCube(att);
          applyPath(mid, p1);
          const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
            pt.slicePermP[slicePermCoord(mid.ep)]);
          const lastM = p1[p1.length - 1];
          const bf = lastM === undefined ? -1 : (lastM / 3) | 0;
          const bp = lastM === undefined ? 0 : lastM % 3;
          for (const lim2 of [h2, h2 + 3, h2 + 4]) {
            if (lim2 > 18) continue;
            // Recursive reference.
            const ctxR = { nodes: 0, limit: 200000 };
            const ref = phase2Find(mid, lim2, mt, pt, ctxR, bf, bp);
            const refNodes = ctxR.nodes;
            // Task version, sliced (resume exercised). Small slice for
            // small searches, larger slice for big ones.
            const slice = refNodes < 5000 ? 1 : 997;
            const ctxT = { nodes: 0, limit: 200000 };
            const task = phase2Task(mid, lim2, mt, pt, bf, bp);
            let res = null;
            let guard = 0;
            while (guard++ < 1000000) {
              res = phase2Step(task, ctxT, slice);
              if (res.status !== 'capped') break;
              if (ctxT.nodes >= ctxT.limit) break;
            }
            if (res.status === 'capped' && ctxT.nodes < ctxT.limit) {
              throw new Error('task-verify: task stuck capped with budget left');
            }
            const taskPath = res.status === 'found' ? res.path : null;
            const refKey = ref === null ? 'null' : ref.join(',');
            const taskKey = taskPath === null ? 'null' : taskPath.join(',');
            if (refKey !== taskKey) {
              throw new Error(`task-verify: path mismatch lim2=${lim2} h2=${h2} ref=${refKey} task=${taskKey}`);
            }
            if (ctxT.nodes !== refNodes) {
              throw new Error(`task-verify: node mismatch lim2=${lim2} h2=${h2} ref=${refNodes} task=${ctxT.nodes}`);
            }
            tested++;
            if (ref !== null) found++;
            else if (refNodes < 200000) exhausted++;
            else budgetHit++;
          }
        }
      }
    }
  }
  // Budget-hit case: tiny ctx limit forces the recursive version to stop
  // mid-search; the task must consume exactly the same nodes and end capped.
  {
    const cube = cubes[0];
    const att = conjugateCube(cube, 0);
    const ctx1 = { nodes: 0, limit: 2000000 };
    const init = beamInitState(att, pt);
    const r = phase1Beam(new Map([[0, [init]]]), 12, mt, pt, ctx1, 4, 512);
    const p1 = r.paths[0];
    const mid = cloneCube(att);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    const ctxR = { nodes: 0, limit: 1000 };
    const ref = phase2Find(mid, Math.min(18, h2 + 4), mt, pt, ctxR, -1, 0);
    const ctxT = { nodes: 0, limit: 1000 };
    const task = phase2Task(mid, Math.min(18, h2 + 4), mt, pt, -1, 0);
    let res = null;
    let guard = 0;
    while (guard++ < 10000) {
      res = phase2Step(task, ctxT, 997);
      if (res.status !== 'capped') break;
    }
    if (ref !== null || ctxR.nodes !== 1000) {
      throw new Error('task-verify: budget-hit reference unexpected ref=' + (ref && ref.length) + ' nodes=' + ctxR.nodes);
    }
    if (res.status !== 'capped' || ctxT.nodes !== 1000) {
      throw new Error('task-verify: budget-hit task mismatch status=' + res.status + ' nodes=' + ctxT.nodes);
    }
    budgetHit++;
    tested++;
  }
  console.log(`TASK-VERIFY OK tested=${tested} found=${found} exhausted=${exhausted} budgetHit=${budgetHit}`);
}

if (process.argv.includes('--selftest')) {
  selfTest();
} else if (process.argv.includes('--task-verify')) {
  taskVerify();
} else {
  main();
}
