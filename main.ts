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

function searchAttempt(att, mt, pt, ctx, bestLen, target, beamWidth) {
  let best = null;
  const cap = (C_MODE === 1 || C_MODE === 3) ? C_CAP : 0;
  const paths = phase1Find(att, 12, mt, pt, ctx, POOL_MODE ? 30 : 10, beamWidth);
  const scored = paths.map((p1, idx) => {
    const mid = cloneCube(att);
    applyPath(mid, p1);
    const h2 = Math.max(pt.cornP[cornPermCoord(mid.cp)], pt.edgeP[edge8Coord(mid.ep)],
      pt.slicePermP[slicePermCoord(mid.ep)]);
    return { p1, mid, h2, total: p1.length + h2, idx };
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
    const total = s.p1.concat(p2);
    if (SHORT_FRAME) SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length, invFace: SHORT_FRAME.invFace, inv: SHORT_FRAME.inv, ax: SHORT_FRAME.ax });
    if (!best || total.length < best.length) best = total;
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
      const total = s.p1.concat(p2);
      if (SHORT_FRAME) SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length, invFace: SHORT_FRAME.invFace, inv: SHORT_FRAME.inv, ax: SHORT_FRAME.ax });
      if (total.length < best.length) best = total;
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
    const total = s.p1.concat(p2);
    if (SHORT_FRAME) SHORT_POOL.push({ p1: s.p1.slice(), mid: cloneCube(s.mid), h2: s.h2, p2len: p2.length, invFace: SHORT_FRAME.invFace, inv: SHORT_FRAME.inv, ax: SHORT_FRAME.ax });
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

// One axis, cube only, full budget: the concentrated second pass. The
// quota split of solveCube can starve a hard cube (no attempt gets enough
// nodes to find anything); this guarantees the best axis (or the default
// U/D axis when nothing was found) gets the whole budget, exactly as v1's
// second pass did.
function solveCubeAxis(cube, mt, pt, nodeBudget, beamWidth, ax) {
  const ctx = { nodes: 0, limit: nodeBudget };
  const att = conjugateCube(cube, ax);
  let best = null;
  SHORT_FRAME = { invFace: ROTATIONS[ax].invFace, inv: false, ax };
  const found = searchAttempt(att, mt, pt, ctx, null, 20, beamWidth);
  if (found) best = mapPathBack(found, ROTATIONS[ax].invFace);
  if (!best) {
    SHORT_FRAME = { invFace: ROTATIONS[ax].invFace, inv: false, ax };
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
// { moves, axis } (raw, unnormalized) or null.
function solveBaseCube(cube, mt, pt) {
  let best = null;
  let bestAxis = -1;
  const first = solveCube(cube, mt, pt, NODES_PER_CUBE, 2000, true);
  if (first) { best = first.moves; bestAxis = first.axis; }
  if (!best || best.length > 22) {
    // (e) Skip rule: a first-pass answer of 22 or fewer skips the
    // concentrated second pass — it improves short cubes only rarely
    // (1 cube in 60 tuning cubes: holdout-101 i007, 21 -> 19) while
    // costing ~60% of the wall. The second pass still runs for unsolved
    // cubes and for first-pass answers of 23 or more.
    const second = solveCubeAxis(cube, mt, pt, NODES_PER_CUBE * 2, 10000, first ? first.axis : 0);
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
  const base = solveBaseCube(cube, mt, pt);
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
  if (best.length >= 24 && (!idImproved || idGain <= 1)) {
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
    const m3 = solveBaseCube(cube, mt, pt);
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

if (process.argv.includes('--selftest')) {
  selfTest();
} else {
  main();
}
