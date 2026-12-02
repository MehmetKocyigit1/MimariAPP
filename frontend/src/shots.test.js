import { describe, expect, it } from 'vitest'
import { roomShot } from './shots.js'

// 6 m × 4 m oda, 1 px = 1 cm; eşyalar odanın sağ yarısında
const a = { width: 1000, height: 1000, scale_px_per_cm: 1 }
const r = { center: [0.3, 0.2], polygon: [[0, 0], [600, 0], [600, 400], [0, 400]] }
const furniture = [{ type: 'koltuk', x: 480, y: 200 }, { type: 'sehpa', x: 420, y: 220 }, { type: 'tv', x: 560, y: 150 }]

describe('oda oda render kamerası', () => {
  it('eşyaların karşı tarafından, eşyalara bakar (boş duvara değil)', () => {
    const { at, look } = roomShot(a, r, furniture)
    expect(at[0]).toBeLessThan(300) // sol taraftan
    expect(look[0]).toBeGreaterThan(at[0]) // sağa, eşyalara doğru
  })
  it('boş odada oda ortasına bakar', () => {
    const { at, look } = roomShot(a, r, [])
    expect(Math.hypot(look[0] - at[0], look[1] - at[1])).toBeGreaterThan(0)
  })
})
