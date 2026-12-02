import * as THREE from 'three'
import { isReal, pbrMaterial } from './assets.js'

// Kanvasla çizilen (indirme gerektirmeyen) zemin/yüzey dokuları. size: dokunun gerçek boyu (m);
// zemin şekli metre cinsinden UV taşır, repeat = 1/size ile gerçek ölçüde döşenir.
const SIZE = { wood: 2.4, tile: 2.4, herringbone: 1.2, marble: 2.4, plain: 1, fabric: 0.4, plaster: 2, grass: 4 }
const PX = 1024
const cache = {}

// tohumlu rastgele: her açılışta aynı desen
function rng(seed) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}

function draw(kind, hex) {
  const c = document.createElement('canvas')
  c.width = c.height = PX
  const g = c.getContext('2d')
  if (!g) return c // kanvassız ortam (testler): dokusuz
  const base = new THREE.Color(hex)
  const tone = (l, s = 0) => `#${base.clone().offsetHSL(0, s, l).getHexString()}`
  const r = rng(7)
  const m = PX / SIZE[kind] // px / metre
  g.fillStyle = tone(0)
  g.fillRect(0, 0, PX, PX)
  if (kind === 'wood') {
    // 20 cm genişliğinde, 120 cm boyunda kaydırmalı tahtalar, ince damar çizgileri
    const pw = 0.2 * m
    const pl = 1.2 * m
    for (let i = 0; i * pw < PX; i++) {
      const off = (i % 3) * pl * 0.37
      for (let y = -off; y < PX; y += pl) {
        g.fillStyle = tone((r() - 0.5) * 0.08, (r() - 0.5) * 0.05)
        g.fillRect(i * pw, y, pw, pl)
        g.strokeStyle = tone(-0.08)
        g.globalAlpha = 0.25
        for (let k = 0; k < 9; k++) {
          const x = i * pw + r() * pw
          g.beginPath()
          g.moveTo(x, y)
          g.bezierCurveTo(x + (r() - 0.5) * 8, y + pl / 3, x + (r() - 0.5) * 8, y + (2 * pl) / 3, x, y + pl)
          g.lineWidth = 0.6 + r()
          g.stroke()
        }
        g.globalAlpha = 1
        g.fillStyle = tone(-0.2)
        g.fillRect(i * pw, y, pw, 1.5) // uç derzi
      }
      g.fillRect(i * pw, 0, 1.5, PX) // yan derz
    }
  } else if (kind === 'herringbone') {
    // balıksırtı: 10×50 cm tahtalar ±45°
    const w = 0.1 * m
    const L = 0.5 * m
    g.save()
    g.translate(PX / 2, PX / 2)
    g.rotate(Math.PI / 4)
    // merdiven: yatay tahta (k·w, k·w), altında dikey tahta; merdivenler (L, −L) kaydırılarak döşenir
    for (let s = -8; s <= 8; s++) {
      for (let k = -40; k <= 40; k++) {
        const ox = k * w + s * L
        const oy = k * w - s * L
        for (const [dx, dy, ww, hh] of [[ox, oy, L, w], [ox, oy + w, w, L]]) {
          g.fillStyle = tone((r() - 0.5) * 0.1, (r() - 0.5) * 0.05)
          g.fillRect(dx, dy, ww, hh)
          g.strokeStyle = tone(-0.18)
          g.lineWidth = 1.2
          g.strokeRect(dx, dy, ww, hh)
        }
      }
    }
    g.restore()
  } else if (kind === 'tile') {
    // 60×120 cm seramik, 2 mm derz, hafif ton farkı
    for (let y = 0; y < PX; y += 0.6 * m) {
      for (let x = 0; x < PX; x += 1.2 * m) {
        g.fillStyle = tone((r() - 0.5) * 0.03)
        g.fillRect(x, y, 1.2 * m, 0.6 * m)
      }
    }
    g.fillStyle = tone(-0.12)
    for (let y = 0; y < PX; y += 0.6 * m) g.fillRect(0, y, PX, 2)
    for (let x = 0; x < PX; x += 1.2 * m) g.fillRect(x, 0, 2, PX)
  } else if (kind === 'marble') {
    // mermer: yumuşak bulut + kıvrımlı damarlar; açık zeminde koyu, koyu zeminde açık damar
    const dark = base.getHSL({}).l < 0.4
    for (let i = 0; i < 40; i++) {
      g.fillStyle = tone((r() - 0.5) * 0.05)
      g.globalAlpha = 0.25
      g.beginPath()
      g.arc(r() * PX, r() * PX, 60 + r() * 160, 0, Math.PI * 2)
      g.fill()
    }
    g.globalAlpha = 1
    for (let i = 0; i < 14; i++) {
      g.strokeStyle = dark ? tone(0.35) : tone(-0.25 - r() * 0.15)
      g.globalAlpha = 0.25 + r() * 0.4
      g.lineWidth = 0.5 + r() * 2
      g.beginPath()
      let x = r() * PX
      let y = 0
      g.moveTo(x, y)
      while (y < PX) {
        const nx = x + (r() - 0.45) * 90
        const ny = y + 40 + r() * 80
        g.quadraticCurveTo(x + (r() - 0.5) * 60, (y + ny) / 2, nx, ny)
        x = nx
        y = ny
      }
      g.stroke()
    }
    g.globalAlpha = 1
    // 120 cm plaka derzi
    g.fillStyle = tone(-0.08)
    for (let p = 0; p < PX; p += 1.2 * m) {
      g.fillRect(0, p, PX, 1.5)
      g.fillRect(p, 0, 1.5, PX)
    }
  } else if (kind === 'fabric') {
    // kumaş: sık atkı/çözgü çizgileri, döşemelik dokuma görünümü
    for (let k = 0; k < PX; k += 3) {
      g.fillStyle = tone((r() - 0.5) * 0.06)
      g.fillRect(0, k, PX, 1.5)
      g.fillStyle = tone((r() - 0.5) * 0.06)
      g.fillRect(k, 0, 1.5, PX)
    }
  } else if (kind === 'grass') {
    // çim: binlerce kısa, açık-koyu yeşil çizgi
    for (let k = 0; k < 26000; k++) {
      g.strokeStyle = tone((r() - 0.5) * 0.16, (r() - 0.5) * 0.1)
      g.lineWidth = 1 + r()
      const [x, y] = [r() * PX, r() * PX]
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 6)
      g.stroke()
    }
  } else {
    // düz yüzey / sıva: hafif gren, plastik görünmesin (sıvada biraz daha belirgin)
    const amp = kind === 'plaster' ? 10 : 6
    const img = g.getImageData(0, 0, PX, PX)
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (r() - 0.5) * amp
      img.data[i] += n
      img.data[i + 1] += n
      img.data[i + 2] += n
    }
    g.putImageData(img, 0, 0)
  }
  return c
}

// Paylaşılan doku (dispose edilmez: önbellekte kalır, aynı seçim tekrar çizilmez)
export function texture(kind, hex) {
  const key = `${kind}-${hex}`
  if (!cache[key]) {
    const t = new THREE.CanvasTexture(draw(kind, hex))
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    t.repeat.set(1 / SIZE[kind], 1 / SIZE[kind])
    t.userData.shared = true
    cache[key] = t
  }
  return cache[key]
}

// zemin malzemesi: cilalı mermer/seramik parlak, ahşap mat
// gerçek (indirilmiş) PBR doku karşılığı; duvar sıvası seçilen boyayla tonlanır
const REAL_OF = { wood: 'laminat', herringbone: 'balik_sirti', marble: 'mermer', tile: 'seramik', plaster: 'siva', grass: 'cim' }

export function surfaceMaterial(kind, hex) {
  if (isReal() && REAL_OF[kind]) return pbrMaterial(REAL_OF[kind], kind === 'plaster' ? { tint: hex, normalScale: 0.4 } : {}) // sıvada kabartma hafif: yan ışıkta çizgili görünmesin
  const rough = { marble: 0.18, tile: 0.35, wood: 0.6, herringbone: 0.55, plain: 0.7, fabric: 0.95, plaster: 0.92, grass: 1 }[kind] ?? 0.7
  return new THREE.MeshStandardMaterial({ map: texture(kind, hex), roughness: rough, metalness: 0 })
}
