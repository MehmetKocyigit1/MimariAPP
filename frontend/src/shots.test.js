import { describe, expect, it } from 'vitest'
import { roomShot, stairHeight } from './shots.js'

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

describe('merdivende yükseklik', () => {
  const st = { x: 0, z: 0, alongX: true, len: 4, w: 1 }
  it('ilk kol ileri çıkar, ikinci kol geri döner; merdiven dışında null', () => {
    expect(stairHeight(st, 0, 0.5, 0, 3, 2)).toBeCloseTo(0)
    expect(stairHeight(st, 2, 0.5, 1.4, 3, 2)).toBeCloseTo(1.5)
    expect(stairHeight(st, 4, 0.5, 3, 3, 2)).toBeCloseTo(3) // 1. kata varış
    expect(stairHeight(st, 3, 0.5, 3.2, 3, 2)).toBeCloseTo(3.75) // 2. kol geri yönde çıkar
    expect(stairHeight(st, 2, 3, 0, 3, 2)).toBeNull()
  })
})
