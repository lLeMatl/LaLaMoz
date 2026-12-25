// A* on the tile grid (8-neighbour, no corner cutting). Costs come from the caller.
export class PathFinder {
  n: number;
  g: Float32Array; f: Float32Array; parent: Int32Array; stamp: Uint32Array; closed: Uint32Array; cur = 0;
  heap: number[] = [];
  constructor(n: number) {
    this.n = n; const c = n * n;
    this.g = new Float32Array(c); this.f = new Float32Array(c); this.parent = new Int32Array(c);
    this.stamp = new Uint32Array(c); this.closed = new Uint32Array(c);
  }
  private push(i: number) {
    const h = this.heap, f = this.f; h.push(i); let k = h.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (f[h[p]] <= f[i]) break; h[k] = h[p]; k = p; }
    h[k] = i;
  }
  private pop() {
    const h = this.heap, f = this.f, top = h[0], last = h.pop()!;
    if (h.length) {
      let k = 0; const len = h.length;
      for (;;) {
        let c = 2 * k + 1; if (c >= len) break;
        if (c + 1 < len && f[h[c + 1]] < f[h[c]]) c++;
        if (f[h[c]] >= f[last]) break;
        h[k] = h[c]; k = c;
      }
      h[k] = last;
    }
    return top;
  }
  /** Returns tile indices from the step after start up to the end; the closest reachable tile if the goal can't be reached. */
  find(sx: number, sz: number, gx: number, gz: number, cost: (i: number) => number, reached: (x: number, z: number) => boolean, maxNodes = 7000): number[] | null {
    const n = this.n;
    if (sx < 0 || sz < 0 || sx >= n || sz >= n) return null;
    if (this.cur >= 0xfffffffe) {
      this.stamp.fill(0);
      this.closed.fill(0);
      this.cur = 0;
    }
    this.cur++; const cur = this.cur; this.heap.length = 0;
    const si = sz * n + sx; this.g[si] = 0; this.f[si] = 0; this.parent[si] = -1; this.stamp[si] = cur; this.push(si);
    let best = si, bestH = Infinity, expanded = 0, found = -1;
    const hh = (x: number, z: number) => { const dx = Math.abs(x - gx), dz = Math.abs(z - gz); return (dx + dz) + (1.41421356 - 2) * Math.min(dx, dz); };
    while (this.heap.length) {
      const i = this.pop(); if (this.closed[i] === cur) continue; this.closed[i] = cur;
      const x = i % n, z = (i / n) | 0;
      if (reached(x, z)) { found = i; break; }
      const h0 = hh(x, z); if (h0 < bestH) { bestH = h0; best = i; }
      if (++expanded > maxNodes) break;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = x + dx, nz = z + dz; if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
        const j = nz * n + nx; if (this.closed[j] === cur) continue;
        const cj = cost(j); if (!isFinite(cj)) continue;
        if (dx && dz) { if (!isFinite(cost(z * n + nx)) || !isFinite(cost(nz * n + x))) continue; }
        const ng = this.g[i] + cj * (dx && dz ? 1.41421356 : 1);
        if (this.stamp[j] !== cur || ng < this.g[j]) {
          // Slight tie-breaker toward smaller h cuts open-map expansions and avoids staircase paths
          this.stamp[j] = cur; this.g[j] = ng; this.f[j] = ng + hh(nx, nz) * 1.001; this.parent[j] = i; this.push(j);
        }
      }
    }
    const end = found >= 0 ? found : best;
    if (end === si) return found >= 0 ? [] : null;
    const out: number[] = []; let k = end;
    while (k !== si && k >= 0) { out.push(k); k = this.parent[k]; }
    out.reverse(); return out;
  }
}
