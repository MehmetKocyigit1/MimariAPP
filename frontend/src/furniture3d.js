import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { texture } from './textures.js'

// Katalog eşyasından (cm) basit parçalarla 3D model. Yerel eksen: metre, taban y=0,
// ayak izi ortada; x = en (w), z = derinlik (d), arka yüz -z.
const WOOD = '#b08a62' // açık meşe
const DARK = '#232326' // mat siyah
const METAL = '#a1a1aa'
const WHITE = '#f4f4f5'
const GLASS_GRAY = '#cbd5e1'
const WOODS = new Set([WOOD, '#c4a07a'])
const UPHOLSTERED = new Set(['koltuk', 'tekli', 'kose-koltuk', 'puf', 'ofis-sandalyesi'])

// finishes: malzeme seçiciden { cabinet, counter: { color, tex } | null } (mutfak dolabı ve tezgâh)
export function furnitureMesh(c, selected, finishes = {}) {
  const g = new THREE.Group()
  const mats = {}
  // yüzey: metal parlak, seramik/cam düzgün, kumaş/ahşap mat
  const finish = (color) =>
    color === METAL ? { metalness: 0.9, roughness: 0.28 } : color === GLASS_GRAY || color === '#0a0a0a' || color === '#dbeafe' ? { roughness: 0.08, metalness: 0.2 } : color === WHITE ? { roughness: 0.3 } : { roughness: 0.78 }
  const mat = (color) => {
    // ahşap tonları gerçek ahşap dokusuyla (önbellekte bir kez çizilir)
    if (WOODS.has(color)) return mat(surf({ tex: 'wood', color: parseInt(color.slice(1), 16) }))
    return (mats[color] ??= new THREE.MeshStandardMaterial({ color, ...finish(color), emissive: selected ? 0x5b21b6 : 0x000000, emissiveIntensity: 0.35 }))
  }
  // kutu: (x, y, z) = taban ortası
  const box = (color, w, h, d, x = 0, y = 0, z = 0) => {
    // köşeler yuvarlatılır (modern, yumuşak görünüm); çok ince parçalar düz kalır
    const r = Math.min(0.03, Math.min(w, h, d) / 2 - 0.002)
    const m = new THREE.Mesh(r > 0.004 ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d), mat(color))
    m.position.set(x, y + h / 2, z)
    g.add(m)
    return m
  }
  const cyl = (color, r, h, x = 0, y = 0, z = 0, rTop = r) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, 20), mat(color))
    m.position.set(x, y + h / 2, z)
    g.add(m)
    return m
  }
  const ball = (color, r, x, y, z) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat(color))
    m.position.set(x, y, z)
    g.add(m)
  }
  const legs = (color, w, d, h, s = 0.04, inset = 0.03) => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(color, s, h, s, sx * (w / 2 - inset - s / 2), 0, sz * (d / 2 - inset - s / 2))
  }

  // seçilen malzeme: renk yerine dokulu yüzey (mermer tezgâh parlak, ahşap dolap mat)
  const surf = (f, fallback) => {
    if (!f) return fallback
    const key = `${f.tex}-${f.color}`
    mats[key] ??= new THREE.MeshStandardMaterial({ map: f.tex === 'plain' ? null : texture(f.tex, f.color), color: f.tex === 'plain' ? f.color : 0xffffff, roughness: f.tex === 'marble' ? 0.15 : f.tex === 'wood' ? 0.6 : 0.35, emissive: selected ? 0x5b21b6 : 0x000000, emissiveIntensity: 0.35 })
    return key
  }
  const W = c.w / 100, D = c.d / 100, H = c.h / 100
  const kitchen = c.type === 'tezgah' || c.type === 'ada'
  // döşemeli eşya kumaş dokusuyla
  const col = kitchen ? surf(finishes.cabinet, c.color) : UPHOLSTERED.has(c.type) ? surf({ tex: 'fabric', color: parseInt(c.color.slice(1), 16) }) : c.color
  const top = surf(finishes.counter, '#3f3f46')

  switch (c.type) {
    case 'koltuk':
    case 'tekli': {
      const arm = 0.16, leg = 0.08, base = 0.25, seatY = leg + base
      legs(METAL, W, D, leg, 0.03, 0.06) // ince metal ayak
      box(col, W, base, D, 0, leg)
      // ayrı minderler: üçlüde 3, tekli 1; aralarında ince boşluk
      const n = W > 1.2 ? 3 : 1
      const cw = (W - 2 * arm) / n
      for (let i = 0; i < n; i++) {
        const x = -W / 2 + arm + cw * (i + 0.5)
        box(col, cw - 0.012, 0.14, D - 0.24, x, seatY, 0.11) // oturak minderi
        box(col, cw - 0.012, H - seatY - 0.04, 0.2, x, seatY, -D / 2 + 0.2).rotation.x = -0.12 // hafif yatık sırt minderi
      }
      box(col, W, H - seatY - 0.1, 0.12, 0, seatY, -D / 2 + 0.06) // sırt gövdesi
      for (const s of [-1, 1]) box(col, arm, Math.min(0.62, H) - leg, D, s * (W / 2 - arm / 2), leg)
      break
    }
    case 'sehpa':
      box(col, W, 0.04, D, 0, H - 0.04)
      box(col, W - 0.1, 0.02, D - 0.1, 0, 0.1)
      legs(col, W, D, H - 0.04)
      break
    case 'tv': {
      box(col, W, H, D)
      box(DARK, 0.01, H - 0.12, 0.005, 0, 0.06, D / 2) // kapak ayrımı
      const tw = W * 0.75, th = tw * 0.56
      box(DARK, 0.3, 0.02, 0.2, 0, H)
      box(DARK, 0.05, 0.1, 0.03, 0, H)
      box('#0a0a0a', tw, th, 0.04, 0, H + 0.08)
      break
    }
    case 'somine':
      box(col, W, H - 0.06, D)
      box('#1c1917', W * 0.5, H * 0.45, 0.02, 0, 0.12, D / 2) // ocak ağzı
      box('#ea580c', W * 0.3, 0.06, 0.02, 0, 0.14, D / 2 + 0.001) // köz
      box('#a8a29e', W, 0.06, D, 0, H - 0.06, 0) // raf: katalog ölçüsünü (W×D) aşmasın, yerleşim gerçek ölçüyle tutsun
      break
    case 'masa':
      box(col, W, 0.04, D, 0, H - 0.04)
      legs(col, W, D, H - 0.04, 0.06, 0.06)
      break
    case 'sandalye':
      box(col, W, 0.04, D, 0, 0.43)
      legs(col, W, D, 0.43, 0.035, 0.01)
      for (const s of [-1, 1]) box(col, 0.035, H - 0.47, 0.035, s * (W / 2 - 0.03), 0.47, -D / 2 + 0.03)
      box(col, W, 0.2, 0.03, 0, H - 0.22, -D / 2 + 0.03) // sırt
      break
    case 'cift-yatak':
    case 'tek-yatak': {
      const frame = 0.25
      box(WOOD, W, frame, D)
      box(WHITE, W - 0.04, H - frame, D - 0.04, 0, frame) // şilte
      box('#a7ada3', W - 0.02, 0.04, D * 0.6, 0, H - 0.02, D * 0.2) // örtü (adaçayı yeşili)
      box(WOOD, W, 1.0, 0.06, 0, 0, -D / 2 + 0.03) // başlık
      const n = c.type === 'cift-yatak' ? 2 : 1
      for (let i = 0; i < n; i++) box(WHITE, (W - 0.12) / n - 0.04, 0.12, 0.35, ((i + 0.5) / n - 0.5) * (W - 0.12), H, -D / 2 + 0.3)
      break
    }
    case 'komodin':
      legs(DARK, W, D, 0.06, 0.03, 0.02)
      box(col, W, H - 0.06, D, 0, 0.06)
      box(DARK, W - 0.06, 0.005, 0.005, 0, H * 0.55, D / 2) // çekmece ayrımı
      box(METAL, 0.08, 0.015, 0.02, 0, H * 0.75, D / 2)
      box(METAL, 0.08, 0.015, 0.02, 0, H * 0.3, D / 2)
      break
    case 'dolap':
      box(col, W, H, D)
      box(DARK, 0.006, H - 0.04, 0.005, 0, 0.02, D / 2) // kapak ayrımı
      for (const s of [-1, 1]) box(METAL, 0.015, 0.3, 0.025, s * 0.05, H * 0.45, D / 2)
      break
    case 'tezgah':
      box('#52525b', W - 0.02, 0.1, D - 0.06, 0, 0, -0.03) // süpürgelik
      box(col, W, H - 0.14, D - 0.02, 0, 0.1, -0.01)
      for (let x = -W / 2 + 0.6; x < W / 2 - 0.01; x += 0.6) box(DARK, 0.005, H - 0.18, 0.005, x, 0.12, D / 2 - 0.02) // dolap kapakları
      box(top, W, 0.04, D, 0, H - 0.04) // tezgâh üstü
      box(METAL, 0.5, 0.01, 0.4, W / 4, H, 0) // eviye
      cyl(METAL, 0.015, 0.3, W / 4, H, -D / 2 + 0.06)
      break
    case 'buzdolabi':
      box(col, W, H, D)
      box(DARK, W - 0.02, 0.006, 0.005, 0, H * 0.62, D / 2)
      box(METAL, 0.02, 0.35, 0.03, W / 2 - 0.06, H * 0.25, D / 2)
      box(METAL, 0.02, 0.25, 0.03, W / 2 - 0.06, H * 0.66, D / 2)
      break
    case 'kuvet':
      box(col, W, H, D)
      box(GLASS_GRAY, W - 0.12, 0.01, D - 0.12, 0, H - 0.005) // iç hazne
      cyl(METAL, 0.015, 0.15, W / 2 - 0.08, H, 0)
      break
    case 'dus':
      box(col, W, H, D)
      cyl(METAL, 0.04, 0.005, 0, H, 0)
      cyl(METAL, 0.012, 2.0, W / 2 - 0.06, H, -D / 2 + 0.06) // duş borusu
      cyl(METAL, 0.08, 0.02, W / 2 - 0.15, H + 1.9, -D / 2 + 0.15)
      break
    case 'lavabo':
      box(WOOD, W - 0.04, H - 0.16, D - 0.04, 0, 0.02, -0.02)
      box(col, W, 0.14, D, 0, H - 0.14)
      box(GLASS_GRAY, W - 0.14, 0.005, D - 0.16, 0, H, 0.03)
      cyl(METAL, 0.015, 0.18, 0, H, -D / 2 + 0.05)
      box('#dbeafe', W, 0.7, 0.02, 0, H + 0.3, -D / 2 + 0.01) // ayna
      break
    case 'klozet': {
      const tank = 0.18
      box(col, W, 0.8, tank, 0, 0, -D / 2 + tank / 2) // rezervuar
      const bowl = cyl(col, W / 2 - 0.04, H - 0.03, 0, 0, tank / 2, W / 2)
      bowl.scale.z = (D - tank) / W
      const seat = cyl(WHITE, W / 2, 0.03, 0, H - 0.03, tank / 2)
      seat.scale.z = (D - tank) / W
      break
    }
    case 'hali':
      box(col, W, H, D)
      box('#d6c3a5', W - 0.2, 0.002, D - 0.2, 0, H) // iç bordür
      break
    case 'bitki':
      cyl('#a16207', W * 0.35, H * 0.3, 0, 0, 0, W * 0.45) // saksı
      ball('#4d7c4f', W * 0.5, 0, H * 0.55, 0)
      ball('#3f6b41', W * 0.4, W * 0.15, H * 0.78, -W * 0.05)
      ball('#5a8f5c', W * 0.33, -W * 0.15, H * 0.72, W * 0.1)
      break
    case 'kose-koltuk': {
      // L biçimi: arkada uzun kol (W), solda öne uzanan şezlong kolu (D)
      const leg = 0.08, base = 0.25, seatY = leg + base, back = 0.22, arm = 0.16
      box(col, W, base, 0.95, 0, leg, -D / 2 + 0.475)
      box(col, 0.95, base, D - 0.95, -W / 2 + 0.475, leg, 0.475)
      box(col, W - arm, 0.14, 0.95 - back, arm / 2, seatY, -D / 2 + back + (0.95 - back) / 2)
      box(col, 0.95 - arm, 0.14, D - 0.95, -W / 2 + arm + (0.95 - arm) / 2, seatY, 0.475)
      box(col, W, H - leg, back, 0, leg, -D / 2 + back / 2) // sırtlık
      box(col, arm, 0.62 - leg, 0.95, W / 2 - arm / 2, leg, -D / 2 + 0.475) // sağ kolçak
      box(col, arm, 0.62 - leg, D, -W / 2 + arm / 2, leg) // sol kolçak
      legs(DARK, W, D, leg, 0.05, 0.05)
      break
    }
    case 'puf':
      cyl(col, W / 2, H - 0.04, 0, 0.04)
      cyl(DARK, W / 2 - 0.06, 0.04)
      break
    case 'lambader':
      cyl(DARK, 0.15, 0.03)
      cyl(DARK, 0.012, H - 0.35, 0, 0.03)
      cyl('#f3ead8', 0.2, 0.32, 0, H - 0.34, 0, 0.13) // abajur
      break
    case 'kitaplik': {
      box(col, 0.03, H, D, -W / 2 + 0.015)
      box(col, 0.03, H, D, W / 2 - 0.015)
      const books = ['#8b3a3a', '#2f4858', '#c9a227', '#556b4f', '#e7e1d6', '#3a3a3c']
      for (let i = 0; i < 5; i++) {
        const y = i * (H / 5)
        box(col, W - 0.06, 0.025, D, 0, y)
        for (let b = 0; b < 7; b++) box(books[(b + i) % 6], 0.06 + (b % 3) * 0.02, H / 5 - 0.12 - (b % 2) * 0.05, D - 0.08, -W / 2 + 0.1 + b * 0.12, y + 0.025, 0)
      }
      box(col, W - 0.06, 0.025, D, 0, H - 0.025)
      break
    }
    case 'konsol':
      box(col, W, H - 0.12, D, 0, 0.12)
      legs(WOOD, W, D, 0.12, 0.04, 0.04)
      for (const x of [-W / 4, W / 4]) box(DARK, 0.005, H - 0.18, 0.004, x, 0.15, D / 2)
      break
    case 'piyano':
      box(col, W, H, D * 0.6, 0, 0, -D * 0.2)
      box(col, W, 0.12, D, 0, 0.62) // tuş rafı
      box(WHITE, W - 0.2, 0.02, 0.16, 0, 0.74, D / 2 - 0.1) // tuşlar
      box(col, W - 0.3, 0.45, 0.06, 0, 0, D / 2 - 0.08) // bacak paneli
      break
    case 'calisma-masasi':
      box(col, W, 0.03, D, 0, H - 0.03)
      box(DARK, 0.04, H - 0.03, D - 0.06, -W / 2 + 0.04)
      box(DARK, 0.04, H - 0.03, D - 0.06, W / 2 - 0.04)
      box('#0a0a0a', 0.6, 0.36, 0.03, 0, H + 0.12, -D / 2 + 0.12) // ekran
      box(DARK, 0.06, 0.12, 0.06, 0, H, -D / 2 + 0.12)
      break
    case 'ofis-sandalyesi': {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2
        box(DARK, 0.3, 0.03, 0.04, Math.cos(a) * 0.15, 0.04, Math.sin(a) * 0.15).rotation.y = -a
      }
      cyl(METAL, 0.025, 0.4, 0, 0.06)
      box(col, W - 0.08, 0.08, D - 0.1, 0, 0.46)
      box(col, W - 0.12, H - 0.6, 0.06, 0, 0.58, -D / 2 + 0.08)
      break
    }
    case 'sifonyer':
      legs(DARK, W, D, 0.08, 0.03, 0.03)
      box(col, W, H - 0.08, D, 0, 0.08)
      for (let i = 1; i < 4; i++) box(DARK, W - 0.04, 0.005, 0.004, 0, 0.08 + (i * (H - 0.08)) / 4, D / 2)
      break
    case 'ranza':
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(col, 0.06, H, 0.06, sx * (W / 2 - 0.03), 0, sz * (D / 2 - 0.03))
      for (const y of [0.2, H - 0.55]) {
        box(col, W, 0.12, D, 0, y)
        box(WHITE, W - 0.08, 0.15, D - 0.1, 0, y + 0.12)
        box('#a7ada3', W - 0.06, 0.03, D * 0.55, 0, y + 0.27, D * 0.2)
      }
      box(col, W, 0.25, 0.04, 0, H - 0.25, D / 2 - 0.02) // üst korkuluk
      for (let i = 0; i < 4; i++) box(METAL, 0.3, 0.025, 0.025, W / 2 - 0.2, 0.35 + i * 0.3, D / 2) // merdiven basamakları
      break
    case 'bebek-yatagi':
      box(col, W, 0.12, D, 0, 0.25)
      box(WHITE, W - 0.06, 0.1, D - 0.06, 0, 0.37)
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(col, 0.05, H, 0.05, sx * (W / 2 - 0.025), 0, sz * (D / 2 - 0.025))
      for (let z = -D / 2 + 0.1; z < D / 2 - 0.05; z += 0.1) for (const sx of [-1, 1]) box(col, 0.02, H - 0.42, 0.02, sx * (W / 2 - 0.025), 0.37, z)
      break
    case 'ayna':
      box(col, W, H, D)
      box('#dbeafe', W - 0.06, H - 0.06, 0.005, 0, 0.03, D / 2)
      break
    case 'portmanto':
      box(col, W, 0.5, D) // ayakkabılık
      box(col, W, H - 0.9, 0.03, 0, 0.9, -D / 2 + 0.015) // pano
      for (let i = 0; i < 4; i++) box(METAL, 0.02, 0.02, 0.1, -W / 2 + 0.2 + i * 0.2, 1.6, -D / 2 + 0.07) // askılar
      box('#dbeafe', W * 0.45, 0.5, 0.01, W / 4, 1.0, -D / 2 + 0.035) // küçük ayna
      break
    case 'ada':
      box(col, W - 0.1, H - 0.04, D - 0.1)
      box(top, W, 0.04, D, 0, H - 0.04) // taş tezgâh
      for (const x of [-W / 3, 0, W / 3]) box(DARK, 0.18, 0.02, 0.02, x, H * 0.7, D / 2 - 0.04) // kulplar
      break
    case 'firin':
      box(col, W, H - 0.04, D)
      box('#18181b', W, 0.04, D, 0, H - 0.04) // ocak camı
      for (const [x, z] of [[-0.14, -0.13], [0.14, -0.13], [-0.14, 0.13], [0.14, 0.13]]) cyl('#3f3f46', 0.08, 0.005, x, H, z)
      box('#18181b', W - 0.1, 0.4, 0.01, 0, 0.2, D / 2) // fırın camı
      box(METAL, W - 0.16, 0.02, 0.03, 0, 0.66, D / 2 + 0.01)
      break
    case 'bulasik':
      box(col, W, H, D)
      box(METAL, W - 0.1, 0.02, 0.03, 0, H - 0.1, D / 2 + 0.01)
      box(DARK, W, 0.08, 0.01, 0, H - 0.08, D / 2)
      break
    case 'camasir': {
      box(col, W, H, D)
      const door = cyl('#94a3b8', 0.2, 0.02, 0, 0.32, D / 2) // kapak: z eksenine yatırılmış disk
      door.rotation.x = Math.PI / 2
      door.position.set(0, 0.42, D / 2)
      box(DARK, W - 0.08, 0.08, 0.01, 0, H - 0.12, D / 2)
      break
    }
    default:
      box(col, W, H, D)
  }
  g.traverse((o) => {
    o.castShadow = o.receiveShadow = true
  })
  return g
}
