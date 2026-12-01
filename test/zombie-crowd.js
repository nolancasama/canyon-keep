// Crowd measurements shared by the crowd tests and the crowd probe.
// `stacked`: share of live ground zombies with another within `close` tiles
// (their figures merge on screen). `figures`: distinguishable figures after
// merging every pair closer than `close`. `tiles`: distinct ground tiles
// occupied; a single-file stream occupies about one tile per four bodies.
export function crowdStats(g, close = 0.25) {
  const live = g.z.zombies.filter(z => z.hp > 0 && !z.neutralised && z.layer === 0 && !z.climb);
  const parent = live.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const buckets = new Map(), key = (x, y) => x * 1000 + y;
  live.forEach((z, i) => { const k = key(Math.floor(z.x), Math.floor(z.y)); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i); });
  const stacked = new Set();
  live.forEach((z, i) => {
    const bx = Math.floor(z.x), by = Math.floor(z.y);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of buckets.get(key(bx + dx, by + dy)) ?? []) {
      if (j <= i) continue;
      const o = live[j];
      if (Math.hypot(z.x - o.x, z.y - o.y) < close) { stacked.add(i); stacked.add(j); parent[find(i)] = find(j); }
    }
  });
  const figures = new Set(live.map((_, i) => find(i))).size;
  const tiles = new Set(live.map(z => Math.floor(z.y) * 64 + Math.floor(z.x))).size;
  return { live: live.length, figures, stackedPct: live.length ? Math.round(stacked.size / live.length * 100) : 0, tiles };
}
