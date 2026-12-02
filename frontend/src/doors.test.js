import { describe, expect, it } from 'vitest'
import { cutWall, floorLayout } from './doors.js'

describe('duvarda kapı açma', () => {
  const walls = [[0, 100, 600, 100, 20], [0, 0, 0, 400, 20]]
  it('tek tıkla duvarda 90 px açıklık keser, duvar iki parçaya bölünür', () => {
    const r = cutWall(walls, [300, 104], [300, 104], 15, 90)
    expect(r.center).toEqual([300, 100])
    expect(r.segments).toHaveLength(3)
    const [p1, p2] = r.segments.filter((s) => s[1] === 100)
    expect(p2[0] - p1[2] - 20).toBe(90) // görünen açıklık (uçlar yarım kalınlık uzar)
  })
  it('duvardan uzağa tıklanırsa kesmez', () => {
    expect(cutWall(walls, [300, 250], [300, 250], 15, 90)).toBeNull()
  })
})

describe('kata özel açıklıklar', () => {
  const walls = [[0, 100, 600, 100, 20]]
  it('kesilen pencere eklenir, tür değişikliği uygulanır', () => {
    const { segments, openings } = floorLayout(walls, [], { cuts: [{ x: 300, y: 100, w: 120, kind: 'window' }] }, 15)
    expect(segments).toHaveLength(2)
    expect(openings).toEqual([{ seg: [240, 100, 360, 100, 20], kind: 'window', added: true }])
    const b = floorLayout(walls, [], { cuts: [{ x: 300, y: 100, w: 120, kind: 'window' }], kinds: [{ x: 300, y: 100, kind: 'glass' }] }, 15)
    expect(b.openings[0].kind).toBe('glass')
  })
})
