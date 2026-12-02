import { inPoly } from './commands.js'

const SHOT_HALF_FOV = (38 * Math.PI) / 180 // 70° dikey açıda geniş kadrajın yatay yarı açısı (pay bırakılmış)

// Oda oda render için kamera: odanın köşelerinden (ve ortasından) adaylar arasında, eşyaların çoğunu
// kadraja alan ve en derin bakışı veren yer seçilir; bakış eşyaların ağırlık merkezine (boşsa oda ortasına).
// Böylece boş duvara bakan kare çıkmaz. Döner: { at, look } plan px.
export function roomShot(a, r, furniture) {
  const c = [r.center[0] * a.width, r.center[1] * a.height]
  const items = furniture.filter((it) => inPoly([it.x, it.y], r.polygon))
  const target = items.length ? [items.reduce((n, it) => n + it.x, 0) / items.length, items.reduce((n, it) => n + it.y, 0) / items.length] : c
  const ppm = a.scale_px_per_cm * 100
  const cands = r.polygon.map((v) => [c[0] + (v[0] - c[0]) * 0.82, c[1] + (v[1] - c[1]) * 0.82]).filter((p) => inPoly(p, r.polygon))
  cands.push(c)
  let best = null
  for (const p of cands) {
    const dir = Math.atan2(target[1] - p[1], target[0] - p[0])
    const dist = Math.hypot(target[0] - p[0], target[1] - p[1]) / ppm
    // bakış yönünde odanın ne kadar derin olduğu: karşı duvara kadar uzaklık
    let depth = 0
    while (depth < 15 && inPoly([p[0] + Math.cos(dir) * (depth + 0.2) * ppm, p[1] + Math.sin(dir) * (depth + 0.2) * ppm], r.polygon)) depth += 0.2
    const seen = items.filter((it) => {
      const d = Math.hypot(it.x - p[0], it.y - p[1]) / ppm
      const da = Math.abs(((Math.atan2(it.y - p[1], it.x - p[0]) - dir + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
      return d > 0.8 && da < SHOT_HALF_FOV
    }).length
    const score = seen * 3 + Math.min(depth, 6) + (dist < 1.2 ? -5 : 0)
    if (!best || score > best.score) best = { score, at: p, dir }
  }
  const look = [best.at[0] + Math.cos(best.dir) * 3 * ppm, best.at[1] + Math.sin(best.dir) * 3 * ppm]
  return { at: best.at, look }
}

// Merdivende ayağın yüksekliği: k. kol k. kattan k+1'e çıkar; tek kollar ileri, çift kollar geri döner (zikzak).
// Konum merdivenin üstündeyse en yakın kolun yüksekliği, değilse null.
export function stairHeight(st, x, z, footY, floorH, flights) {
  const u = st.alongX ? (x - st.x) / st.len : (z - st.z) / st.len
  const v = st.alongX ? z - st.z : x - st.x
  if (u < -0.02 || u > 1.02 || v < -0.05 || v > st.w + 0.05) return null
  const uc = Math.min(1, Math.max(0, u))
  let best = null
  for (let k = 0; k < flights; k++) {
    const h = (k + (k % 2 ? 1 - uc : uc)) * floorH
    if (best === null || Math.abs(h - footY) < Math.abs(best - footY)) best = h
  }
  return best
}
