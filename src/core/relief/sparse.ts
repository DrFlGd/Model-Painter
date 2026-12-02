// Sparse symmetric systems for the relief engine: a matrix in compressed rows
// built from (row, column, value) triples (repeats added, as scipy.sparse
// does), and conjugate gradients with a Jacobi preconditioner, stopping as
// scipy's cg does (the residual under rtol × |b|). Pure.

export interface Csr { n: number; start: Uint32Array; col: Uint32Array; val: Float64Array }

/** A matrix from triples (repeats summed). */
export function csr(n: number, rows: ArrayLike<number>, cols: ArrayLike<number>, vals: ArrayLike<number>): Csr {
  const m = rows.length;
  const count = new Uint32Array(n + 1);
  for (let i = 0; i < m; i++) count[rows[i] + 1]++;
  for (let r = 0; r < n; r++) count[r + 1] += count[r];
  const at = count.slice(0, n), col = new Uint32Array(m), val = new Float64Array(m);
  for (let i = 0; i < m; i++) { const k = at[rows[i]]++; col[k] = cols[i]; val[k] = vals[i]; }
  // sort each row by column and add repeats
  const start = new Uint32Array(n + 1);
  let w = 0;
  const idx: number[] = [];
  for (let r = 0; r < n; r++) {
    start[r] = w;
    idx.length = 0;
    for (let k = count[r]; k < count[r + 1]; k++) idx.push(k);
    idx.sort((a, b) => col[a] - col[b]);
    let last = -1;
    const c2: number[] = [], v2: number[] = [];
    for (const k of idx) {
      if (col[k] === last) v2[v2.length - 1] += val[k];
      else { c2.push(col[k]); v2.push(val[k]); last = col[k]; }
    }
    for (let i = 0; i < c2.length; i++) { col[w] = c2[i]; val[w] = v2[i]; w++; }
  }
  start[n] = w;
  return { n, start, col: col.slice(0, w), val: val.slice(0, w) };
}

export function multiply(a: Csr, x: Float64Array, out: Float64Array): Float64Array {
  for (let r = 0; r < a.n; r++) {
    let s = 0;
    for (let k = a.start[r]; k < a.start[r + 1]; k++) s += a.val[k] * x[a.col[k]];
    out[r] = s;
  }
  return out;
}

export function diagonal(a: Csr): Float64Array {
  const d = new Float64Array(a.n);
  for (let r = 0; r < a.n; r++) for (let k = a.start[r]; k < a.start[r + 1]; k++) if (a.col[k] === r) d[r] += a.val[k];
  return d;
}

/** A plus a diagonal. */
export function addDiagonal(a: Csr, d: ArrayLike<number>): Csr {
  const rows: number[] = [], cols: number[] = [], vals: number[] = [];
  for (let r = 0; r < a.n; r++) {
    for (let k = a.start[r]; k < a.start[r + 1]; k++) { rows.push(r); cols.push(a.col[k]); vals.push(a.val[k]); }
    rows.push(r); cols.push(r); vals.push(d[r]);
  }
  return csr(a.n, rows, cols, vals);
}

const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Solves A x = b (A symmetric, positive definite) by Jacobi-preconditioned conjugate gradients. */
export function conjugateGradient(a: Csr, b: Float64Array, opts: { x0?: Float64Array | null; rtol?: number; maxIter?: number; precond?: Float64Array } = {}): Float64Array {
  const n = a.n;
  const x = opts.x0 ? Float64Array.from(opts.x0) : new Float64Array(n);
  const diag = diagonal(a);
  const inv = opts.precond ?? Float64Array.from(diag, (d) => (d > 0 ? 1 / d : 1));
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  multiply(a, x, q);
  for (let i = 0; i < n; i++) r[i] = b[i] - q[i];
  const tol = (opts.rtol ?? 1e-5) * Math.sqrt(dot(b, b));
  if (Math.sqrt(dot(r, r)) <= tol) return x;
  let rho = 0;
  const maxIter = opts.maxIter ?? n * 10;
  for (let it = 0; it < maxIter; it++) {
    for (let i = 0; i < n; i++) z[i] = inv[i] * r[i];
    const rhoNew = dot(r, z);
    if (it === 0) p.set(z);
    else { const beta = rhoNew / rho; for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i]; }
    rho = rhoNew;
    multiply(a, p, q);
    const alpha = rho / dot(p, q);
    if (!Number.isFinite(alpha)) break;
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * q[i]; }
    if (Math.sqrt(dot(r, r)) <= tol) break;
  }
  return x;
}
