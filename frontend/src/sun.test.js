import { describe, expect, it } from 'vitest'
import { sunPosition, sunVector } from './sun.js'

describe('güneş yönü', () => {
  it('İstanbul, haziran öğlen: güneş güneyde ve ~72° yüksekte', () => {
    const s = sunPosition(41, 6, 12)
    expect(s.elevation).toBeGreaterThan(70)
    expect(s.elevation).toBeLessThan(74)
    expect(Math.abs(s.azimuth - 180)).toBeLessThan(1)
  })
  it('sabah doğuda, gece ufkun altında', () => {
    expect(sunPosition(41, 6, 8).azimuth).toBeLessThan(120)
    expect(sunPosition(41, 12, 22).elevation).toBeLessThan(0)
  })
  it('kuzey planın yukarısındaysa öğlen güneşi +z (planın aşağısı) tarafında', () => {
    expect(sunVector({ city: 'istanbul', month: 6, hour: 12, north: 0 }).pos[2]).toBeGreaterThan(0)
    // kuzey planın sağını gösteriyorsa (90°) güney solda: -x
    expect(sunVector({ city: 'istanbul', month: 3, hour: 12, north: 90 }).pos[0]).toBeLessThan(0)
  })
})
