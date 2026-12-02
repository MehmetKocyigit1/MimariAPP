import { useCallback, useRef } from 'react'

const MAX = 8

// Tekerlek: imlecin altına yakınlaştır. Orta tuş basılı sürükle: kaydır. Orta tuşa çift tık: sıfırla.
// view = kırpan dış kutu, inner = büyüyen iç öğe. Dönüşüm DOM'a doğrudan yazılır (yeniden çizim yok).
export default function usePanZoom() {
  const inner = useRef(null)
  const detach = useRef(null)

  // geri çağırım ref'i: dış kutu sonradan ya da yeniden takılsa da dinleyiciler bağlanır
  const view = useCallback((el) => {
    detach.current?.()
    detach.current = null
    if (!el) return
    let z = { s: 1, x: 0, y: 0 }
    let pan = null
    let lastMid = 0
    const apply = () => {
      if (!inner.current) return
      inner.current.style.transformOrigin = '0 0'
      inner.current.style.transform = z.s === 1 ? '' : `translate(${z.x}px, ${z.y}px) scale(${z.s})`
      inner.current.style.setProperty('--zoom', z.s) // etiketler (oda adı) aynı boyda kalsın
    }
    const wheel = (e) => {
      if (!inner.current) return
      e.preventDefault()
      const s = Math.min(MAX, Math.max(1, z.s * Math.exp(-e.deltaY * 0.0015)))
      const r = inner.current.getBoundingClientRect() // dönüşüm dahil: sol üst = düzen + (x, y)
      const u = (e.clientX - r.left) / z.s
      const v = (e.clientY - r.top) / z.s
      z = s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: z.x - u * (s - z.s), y: z.y - v * (s - z.s) }
      apply()
    }
    // orta tuş düzenleyicinin (Ölçü) çizim/seçim olaylarına ulaşmasın
    const stopMid = (e) => { if (e.button === 1) e.stopPropagation() }
    const down = (e) => {
      if (e.button !== 1) return
      e.preventDefault() // tarayıcının otomatik kaydırmasını kapat
      const now = performance.now()
      if (now - lastMid < 300) { z = { s: 1, x: 0, y: 0 }; apply(); lastMid = 0; return }
      lastMid = now
      if (z.s > 1) { pan = [e.clientX, e.clientY]; el.style.cursor = 'grabbing' }
    }
    const move = (e) => {
      if (!pan) return
      z = { ...z, x: z.x + e.clientX - pan[0], y: z.y + e.clientY - pan[1] }
      pan = [e.clientX, e.clientY]
      apply()
    }
    const up = () => { pan = null; el.style.cursor = '' }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', stopMid, true)
    el.addEventListener('mousedown', down, true)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    detach.current = () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', stopMid, true)
      el.removeEventListener('mousedown', down, true)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [])

  return [view, inner]
}
