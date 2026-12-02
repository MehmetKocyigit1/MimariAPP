import { describe, expect, it } from 'vitest'
import { cutWall } from './doors.js'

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
