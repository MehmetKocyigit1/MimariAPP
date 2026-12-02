import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { fileUrl, planForm } from './api.js'
import BeforeAfter from './BeforeAfter.jsx'
import { CATALOG } from './furniture.js'
import { furnitureMesh } from './furniture3d.js'
import ProjectList from './ProjectList.jsx'

describe('api', () => {
  it('planForm ölçek, duvar ve kapı/pencere düzeltmelerini forma koyar', () => {
    const file = new File(['x'], 'plan.png', { type: 'image/png' })
    const f = planForm(
      file,
      { scale: { pts: [[0, 0.5], [1, 0.5]], cm: 900 }, segments: [[1, 2, 3, 4, 5]], opening_kinds: [{ x: 1, y: 2, kind: 'door' }] },
      { style: 'modern', seed: undefined, note: '' },
    )
    expect(f.get('ref')).toBe('0.0000,0.5000,1.0000,0.5000')
    expect(f.get('ref_cm')).toBe('900')
    expect(JSON.parse(f.get('segments'))).toEqual([[1, 2, 3, 4, 5]])
    expect(JSON.parse(f.get('opening_kinds'))[0].kind).toBe('door')
    expect(f.get('style')).toBe('modern')
    expect(f.has('seed')).toBe(false) // boş değerler gönderilmez
    expect(f.has('note')).toBe(false)
  })

  it('planForm düzenleme yoksa otomatik tespite bırakır', () => {
    const f = planForm(new File(['x'], 'p.png'), { scale: null, segments: null })
    expect(f.has('segments')).toBe(false)
    expect(f.has('ref')).toBe(false)
  })

  it('fileUrl göreli API adresini tamamlar, data: adresine dokunmaz', () => {
    expect(fileUrl('/api/renders/x/image')).toMatch(/\/api\/renders\/x\/image$/)
    expect(fileUrl('data:image/png;base64,AA')).toBe('data:image/png;base64,AA')
  })
})

describe('BeforeAfter', () => {
  it('sürgü ayırıcıyı taşır ve erişilebilir', () => {
    const { container } = render(<BeforeAfter before="a.png" after="b.png" label="Render" />)
    const slider = screen.getByRole('slider', { name: /ayırıcı/i })
    fireEvent.change(slider, { target: { value: '30' } })
    expect(container.querySelector('.ba').style.getPropertyValue('--pos')).toBe('30%')
    expect(screen.getByAltText('Kat planı')).toBeInTheDocument()
  })
})

describe('ProjectList', () => {
  const projects = [
    { id: 'a'.repeat(32), name: 'Zemin kat', updated_at: '2026-11-28T10:00:00Z', renders: 2, building: 'b1', cover_url: '/api/renders/r/image' },
    { id: 'c'.repeat(32), name: 'Tek daire', updated_at: '2026-11-27T10:00:00Z', renders: 0, building: null, cover_url: '/api/projects/c/plan' },
    { id: 'd'.repeat(32), name: '1. kat', updated_at: '2026-11-26T10:00:00Z', renders: 0, building: 'b1', cover_url: '/api/projects/d/plan' },
  ]

  it('projeleri listeler, aynı binanın katlarını yan yana koyar', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(projects), { status: 200 }))
    render(<ProjectList onError={() => {}} />)
    const links = await screen.findAllByRole('link', { name: /kat|daire/i })
    const names = links.map((a) => a.textContent).filter((t) => /Zemin|Tek|1\. kat/.test(t))
    expect(names[0]).toMatch(/Zemin kat/)
    expect(names[1]).toMatch(/1\. kat/) // katlar grup olarak art arda
    expect(screen.getAllByText(/\/2\. kat/)).toHaveLength(2)
    expect(screen.getByText('Projelerim · 3')).toBeInTheDocument()
  })

  it('silme onay ister, onaylanmazsa silmez', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(projects.slice(1, 2)), { status: 200 }))
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ProjectList onError={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /Tek daire projesini sil/ }))
    expect(window.confirm).toHaveBeenCalled()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1)) // yalnızca liste isteği, DELETE yok
  })
})

describe('eşyalar', () => {
  it('katalogda her eşya benzersiz ve gerçek ölçüde', () => {
    expect(new Set(CATALOG.map((c) => c.type)).size).toBe(CATALOG.length)
    for (const c of CATALOG) expect(c.w > 0 && c.d > 0 && c.h > 0).toBe(true)
  })

  it('3D eşya modelinin zemin izi katalog ölçüsünü aşmaz (yerleşim gerçek ölçüyle tutar)', () => {
    // yükseklik kontrol edilmez: baş tahtası, ayna, duş camı, TV gibi parçalar gövde yüksekliğini bilerek aşar
    for (const c of CATALOG) {
      const size = new THREE.Box3().setFromObject(furnitureMesh(c, false)).getSize(new THREE.Vector3())
      expect(size.x, c.type).toBeLessThanOrEqual(c.w / 100 + 0.03)
      expect(size.z, c.type).toBeLessThanOrEqual(c.d / 100 + 0.03)
    }
  })
})
