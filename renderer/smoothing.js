// Lissage des traits à main levée.
// Principe : ré-échantillonnage régulier du tracé, puis lissage gaussien
// (fenêtre adaptative, extrémités conservées), détection des formes fermées
// (un rond reste un rond, refermé proprement), puis simplification.
// Le rendu final passe par des courbes de Bézier (Catmull-Rom) : le trait
// devient fluide sans être déformé.

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

export function resample(pts, spacing) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0].slice()];
  let prev = pts[0];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let cur = pts[i];
    let d = dist(prev, cur);
    while (acc + d >= spacing && d > 0) {
      const t = (spacing - acc) / d;
      const p = [prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t];
      out.push(p);
      prev = p;
      d = dist(prev, cur);
      acc = 0;
    }
    acc += d;
    prev = cur;
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > spacing * 0.25) out.push(last.slice());
  return out;
}

function gaussianKernel(sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = [];
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); s += v; }
  return { r, k: k.map((v) => v / s) };
}

function smoothOpen(pts, sigma) {
  const n = pts.length;
  const { r, k } = gaussianKernel(sigma);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    // Fenêtre symétrique réduite près des extrémités : les extrémités restent en place
    const w = Math.min(r, i, n - 1 - i);
    let x = 0, y = 0, s = 0;
    for (let j = -w; j <= w; j++) {
      const kv = k[j + r];
      x += pts[i + j][0] * kv; y += pts[i + j][1] * kv; s += kv;
    }
    out[i] = [x / s, y / s];
  }
  return out;
}

function smoothClosed(pts, sigma) {
  const n = pts.length;
  const { r, k } = gaussianKernel(sigma);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let x = 0, y = 0;
    for (let j = -r; j <= r; j++) {
      const p = pts[((i + j) % n + n) % n];
      x += p[0] * k[j + r]; y += p[1] * k[j + r];
    }
    out[i] = [x, y];
  }
  return out;
}

// Ramer-Douglas-Peucker
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d2;
      if (L2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
        d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d2 > maxD) { maxD = d2; idx = i; }
    }
    if (maxD > tol2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Lisse un tracé.
 * @param {number[][]} raw points bruts [x, y] en unités du plan
 * @param {number} strength 0 (aucun lissage) à 1 (lissage fort)
 * @param {number} unit taille d'un pixel écran en unités du plan (1 / zoom)
 * @returns {{points:number[][], closed:boolean}}
 */
export function smoothStroke(raw, strength, unit) {
  // supprime les doublons
  const pts = [];
  for (const p of raw) if (!pts.length || dist(pts[pts.length - 1], p) > unit * 0.05) pts.push([p[0], p[1]]);
  if (pts.length < 3) return { points: pts, closed: false };

  const L = pathLength(pts);
  const spacing = unit * 1.5;
  let rs = resample(pts, spacing);
  if (rs.length < 4) return { points: simplify(pts, unit * 0.3), closed: false };

  // Forme fermée ? (rond, nuage, entourage d'une zone)
  const gap = dist(rs[0], rs[rs.length - 1]);
  const closed = L > unit * 60 && gap < Math.max(unit * 14, L * 0.07);

  if (strength <= 0.001) {
    return { points: simplify(pts, unit * 0.25), closed };
  }

  // Sigma (en pixels écran) : jusqu'à 22 px, mais jamais plus de L/20 pour ne
  // pas « dégonfler » les petites formes.
  const sigmaPx = strength * Math.min(22, (L / unit) / 20);
  const sigma = Math.max(0.6, sigmaPx / 1.5); // en nombre d'échantillons

  let sm;
  if (closed) {
    // on retire les échantillons de recouvrement en fin de tracé
    let end = rs.length - 1;
    while (end > rs.length * 0.8 && dist(rs[end], rs[0]) < spacing * 2) end--;
    rs = rs.slice(0, end + 1);
    sm = smoothClosed(rs, sigma);
  } else {
    sm = smoothOpen(rs, sigma);
  }
  const out = simplify(sm, unit * (0.2 + 0.25 * strength));
  if (closed && out.length > 2 && dist(out[0], out[out.length - 1]) < spacing) out.pop();
  return { points: out, closed };
}

/** Courbe Catmull-Rom -> chemin SVG de Bézier cubiques */
export function pointsToPath(pts, closed = false, digits = 2) {
  const f = (v) => +v.toFixed(digits);
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${f(pts[0][0])},${f(pts[0][1])}l0.01,0`;
  if (n === 2) return `M${f(pts[0][0])},${f(pts[0][1])}L${f(pts[1][0])},${f(pts[1][1])}`;
  const get = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
  }
  if (closed) d += 'Z';
  return d;
}

/** Polyligne simple (tracé en cours) */
export function pointsToPolyline(pts, digits = 2) {
  if (!pts.length) return '';
  const f = (v) => +v.toFixed(digits);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) d += `L${f(pts[i][0])},${f(pts[i][1])}`;
  if (pts.length === 1) d += 'l0.01,0';
  return d;
}
