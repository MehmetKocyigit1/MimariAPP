// Duvarda açıklık (kapı/pencere) kesme: Ölçü sekmesindeki araç ve 3D'de "Kapı aç" ortak kullanır.
// Eşya yerleştir'deki açıklık araçları: tür ve genişlik (cm). "Değiştir" var olan açıklığın türünü sırayla çevirir.
export const OPEN_TOOLS = {
  'open-door': ['Kapı aç', 'door', 90],
  'open-window': ['Pencere aç', 'window', 120],
  'open-glass': ['Cam duvar aç', 'glass', 240],
  'open-change': ['Açıklığı değiştir', null, 0],
  'open-close': ['Açıklığı kapat', 'wall', 0],
}
// pencere ve cam duvar doğraması: anahtar → [ad, renk]
export const FRAME_COLORS = { antrasit: ['Antrasit', 0x2b2c30], siyah: ['Siyah', 0x151517], beyaz: ['Beyaz', 0xeeeeea], ahsap: ['Ahşap', 0x8a5a36] }
export const OPEN_KINDS = ['door', 'window', 'glass', 'wall'] // "wall": açıklık kapatılır
export const OPEN_LABEL = { door: 'kapı', window: 'pencere', glass: 'cam duvar', wall: 'duvar (kapalı)' }

const isH = (s) => Math.abs(s[3] - s[1]) <= Math.abs(s[2] - s[0])
const len = (s) => Math.hypot(s[2] - s[0], s[3] - s[1])
const round1 = (v) => Math.round(v * 10) / 10

/**
 * a–b aralığını (plan px) en yakın düz duvardan keser: duvar iki parçaya bölünür, arası açıklık olur.
 * minWidth: aralık bundan darsa ortası korunarak genişletilir (3D'de tek tıkla 90 cm kapı).
 * Döner: { segments, center } ya da uygun duvar yoksa null. Eğik duvarda kesme yok.
 */
export function cutWall(segments, a, b, tol, minWidth = 0) {
  let best = null
  segments.forEach((sg, i) => {
    if (sg[0] !== sg[2] && sg[1] !== sg[3]) return
    const h = isH(sg)
    const off = Math.abs(h ? a[1] - sg[1] : a[0] - sg[0])
    const lo = Math.min(h ? sg[0] : sg[1], h ? sg[2] : sg[3])
    const hi = Math.max(h ? sg[0] : sg[1], h ? sg[2] : sg[3])
    const along = h ? a[0] : a[1]
    if (off <= Math.max(sg[4], tol) && along >= lo && along <= hi && (!best || off < best.off)) best = { i, h, lo, hi, off }
  })
  if (!best) return null
  const sg = segments[best.i]
  const ax = best.h ? 0 : 1
  let c0 = Math.max(best.lo, Math.min(a[ax], b[ax]))
  let c1 = Math.min(best.hi, Math.max(a[ax], b[ax]))
  if (c1 - c0 < minWidth) {
    const mid = Math.min(best.hi - minWidth / 2, Math.max(best.lo + minWidth / 2, (c0 + c1) / 2))
    ;[c0, c1] = [Math.max(best.lo, mid - minWidth / 2), Math.min(best.hi, mid + minWidth / 2)]
  }
  if (c1 - c0 < sg[4]) return null
  const piece = (from, to) => (best.h ? [from, sg[1], to, sg[3], sg[4]] : [sg[0], from, sg[2], to, sg[4]])
  const parts = [piece(best.lo, c0 - sg[4] / 2), piece(c1 + sg[4] / 2, best.hi)].filter((x) => len(x) >= 2).map((x) => x.map(round1))
  const mid = (c0 + c1) / 2
  return {
    segments: [...segments.slice(0, best.i), ...parts, ...segments.slice(best.i + 1)],
    center: best.h ? [round1(mid), sg[1]] : [sg[0], round1(mid)],
    opening: piece(c0, c1).map(round1), // açıklığın kendisi (3D'de lento, cam, kanat bunun üstüne)
  }
}

/**
 * Bir katın düzenlenmiş hâli: plandan gelen duvar/açıklıklara o katın eklemeleri (cuts) ve tür değişiklikleri (kinds).
 * edits: { cuts: [{x, y, w, kind}], kinds: [{x, y, kind}] } (plan px). Plan kendisi değişmez; yalnızca 3D'de uygulanır.
 */
export function floorLayout(segments, openings, edits, tol) {
  if (!edits) return { segments, openings }
  let segs = segments
  const outs = [...openings]
  for (const c of edits.cuts ?? []) {
    const r = cutWall(segs, [c.x, c.y], [c.x, c.y], tol, c.w)
    if (!r) continue
    segs = r.segments
    outs.push({ seg: r.opening, kind: c.kind, added: true })
  }
  const near = (o, k) => Math.hypot((o.seg[0] + o.seg[2]) / 2 - k.x, (o.seg[1] + o.seg[3]) / 2 - k.y) <= tol * 2
  return {
    segments: segs,
    openings: outs.map((o) => {
      const k = (edits.kinds ?? []).findLast((x) => near(o, x))
      return k ? { ...o, kind: k.kind } : o
    }),
  }
}
