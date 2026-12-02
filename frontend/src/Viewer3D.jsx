import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { Sky } from 'three/addons/objects/Sky.js'
import { apiJson, blobToFile, fileUrl, planForm } from './api.js'
import { ROOF_COLORS, ROOM_LABEL, ROOM_PROMPT, WALL_COLORS, inPoly, targetRooms } from './commands.js'
import { catalogItem } from './furniture.js'
import { furnitureMesh } from './furniture3d.js'
import { material } from './materials.js'
import { FRAME_COLORS, OPEN_KINDS, OPEN_TOOLS, floorLayout } from './doors.js'
import { capturePano } from './pano.js'
import { roomShot, stairHeight } from './shots.js'
import { CITIES, DEFAULT_SUN, MONTHS, sunVector } from './sun.js'
import { surfaceMaterial } from './textures.js'
import { MODEL_OF, TREE_MODEL, assetsReady, fitModel, isReal, loadHdri, loadModel, pbrMaterial } from './assets.js'

const SILL = 0.9 // pencere denizliği
const HEAD = 2.1 // kapı/pencere üst kotu (duvar alçaksa duvarın 10 cm altı)
const DOOR_OPEN = (70 * Math.PI) / 180 // kapı kanatları 70° açık
const BODY_R = 0.25 // yürürken duvara en fazla bu kadar yaklaşılır (m)
const SLAB = 0.3 // katlar arası döşeme kalınlığı (m)
const NUDGE_CM = 10 // seçili eşyayı ok tuşlarıyla taşıma adımı (Shift: 5 kat)
const SIZE_MIN = 0.5 // eşya ölçeği sınırları (katalog ölçüsüne göre)
const SIZE_MAX = 2
const SIZE_STEP = 1.1
const clampSize = (v) => Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, v)) * 100) / 100
const EYE = 1.6
const WALK_SPEED = 2.2 // m/sn
const REACH = 8 // yürürken eşya en fazla bu kadar uzağa konur (m)
const LOOK_SPEED = 0.004 // sürükleyerek bakma hassasiyeti (rad/px)
const CLICK_PX = 5 // bundan az kayan basış tıklamadır, fazlası görünümü döndürmek için sürüklemedir

const LIGHTS = {
  gunduz: { bg: 0xcfe3f5, hemi: [0xffffff, 0xb8ad98, 0.9], sun: [0xfff6e8, 2.6, [6, 12, 4]], lamps: 0, env: 0.45 },
  gun_batimi: { bg: 0xe8a06a, hemi: [0xffd2a8, 0x6b4a3a, 0.45], sun: [0xff9a50, 2.2, [12, 2.2, -5]], lamps: 2, env: 0.2 },
  gece: { bg: 0x0b1020, hemi: [0x334466, 0x111118, 0.18], sun: [0x8899cc, 0.15, [-4, 10, -3]], lamps: 9, env: 0.04 },
}
// pencereden içeri vuran gün ışığı: [renk, şiddet]; gece pencere ışığı yok (lambalar yanar)
const WINDOW_LIGHT = { gunduz: [0xe4f0ff, 14], gun_batimi: [0xffb27a, 10] }
const MAX_WINDOW_LIGHTS = 12 // her biri bir gölge haritası çizer; çok pencereli planda kare hızı düşmesin
const ROOM_COLORS = [0xd9cbb4, 0xc9d6c4, 0xd6c3c3, 0xc4cfd9, 0xdbd3b8, 0xcbc4d9, 0xd9c9b8, 0xbfd3cf]
// Seçilen render stiline göre 3D malzemeleri (render'daki prompt'larla uyumlu renkler)
const STYLE_MATERIALS = {
  modern: { wall: 0xe4e4e2, floor: 0xb9b8b3, tex: 'tile', door: 0x2f2f33 },
  klasik: { wall: 0xeee0c8, floor: 0x9c6f45, tex: 'herringbone', door: 0x6b4a2f },
  skandinav: { wall: 0xf8f7f3, floor: 0xd9c19c, tex: 'wood', door: 0xe9e2d4 },
  luks: { wall: 0xe8dfd0, floor: 0xe6e2da, tex: 'marble', door: 0x4a3324 },
}

// Nokta (x, z) bir duvar çizgisine gövde yarıçapı + yarım kalınlıktan yakın mı
function blocked(lines, x, z) {
  if (!lines) return false
  for (const [x1, z1, x2, z2, half] of lines) {
    const dx = x2 - x1
    const dz = z2 - z1
    const L2 = dx * dx + dz * dz || 1e-9
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / L2))
    if (Math.hypot(x - (x1 + t * dx), z - (z1 + t * dz)) < half + BODY_R) return true
  }
  return false
}

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.userData.shared) return // glTF önbelleğindeki asıl modelin geometri/malzemesi
    o.geometry?.dispose()
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
      if (m.map && !m.map.userData.shared) m.map.dispose() // önbellekteki ortak dokular kalır
      m.dispose()
    })
  })
  g.clear()
}

// Plan pikseli → dünya (metre). Plan merkezi orijinde, y aşağı → z
function makeMapper(a) {
  const ppm = a.scale_px_per_cm * 100
  return { ppm, x: (px) => (px - a.width / 2) / ppm, z: (py) => (py - a.height / 2) / ppm }
}

// Kutunun UV'leri metre cinsinden: doku her yüzde gerçek ölçüde tekrar eder (uzun duvarda sünüp çizgilenmez).
// BoxGeometry yüz sırası: ±x (d×h), ±y (w×d), ±z (w×h), her yüz 4 köşe
function worldUV(geo, w, h, d) {
  const uv = geo.attributes.uv
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]
  for (let i = 0; i < uv.count; i++) {
    const [du, dv] = dims[Math.floor(i / 4)]
    uv.setXY(i, uv.getX(i) * du, uv.getY(i) * dv)
  }
  return geo
}

function box(w, h, d, mat) {
  const m = new THREE.Mesh(worldUV(new THREE.BoxGeometry(w, h, d), w, h, d), mat)
  m.castShadow = true
  m.receiveShadow = true
  return m
}

// Duvar parçası boyunca, verilen yükseklik aralığında kutu
function along(seg, m, y0, y1, mat, extend = true) {
  const [x1, y1p, x2, y2p, t] = seg
  const L = Math.hypot(x2 - x1, y2p - y1p) / m.ppm
  const T = t / m.ppm
  // uçlar yarım kalınlık uzatılır: köşede boşluk kalmaz; fazlası T birleşiminde komşu odaya taşıp çizgi yapar
  const b = box(L + (extend ? T : 0), y1 - y0, T, mat)
  b.position.set(m.x((x1 + x2) / 2), (y0 + y1) / 2, m.z((y1p + y2p) / 2))
  b.rotation.y = -Math.atan2(y2p - y1p, x2 - x1)
  return b
}

const STYLE_DOOR = { modern: 'beyaz', klasik: 'klasik', skandinav: 'beyaz', luks: 'ceviz' } // malzeme seçilmediyse stile göre kapı

// Kapı: kasa + iki yüzde pervaz + 70° açık kanat (stile göre düz lake, ceviz, panelli ya da cam) + iki yüzde kol + menteşeler.
// Yerel eksen: x duvar boyunca (açıklık ortası 0), z duvar kalınlığı yönünde.
function doorMesh(seg, m, head, style = 'beyaz') {
  const [x1, y1, x2, y2, t] = seg
  const L = Math.hypot(x2 - x1, y2 - y1) / m.ppm
  const T = t / m.ppm
  const g = new THREE.Group()
  g.position.set(m.x((x1 + x2) / 2), 0, m.z((y1 + y2) / 2))
  g.rotation.y = -Math.atan2(y2 - y1, x2 - x1)
  const f = material({ door: style }, 'door') ?? material({ door: 'beyaz' }, 'door')
  const leafMat = f.tex === 'wood' ? surfaceMaterial('wood', f.color)
    : f.tex === 'glass' ? new THREE.MeshStandardMaterial({ color: 0xdfe8ee, transparent: true, opacity: 0.35, roughness: 0.15, metalness: 0.1 })
    : new THREE.MeshStandardMaterial({ color: f.color, roughness: 0.32 }) // lake: yarı parlak
  const trimMat = f.tex === 'glass' ? new THREE.MeshStandardMaterial({ color: f.color, roughness: 0.4, metalness: 0.6 }) : f.tex === 'wood' ? leafMat : new THREE.MeshStandardMaterial({ color: f.color, roughness: 0.4 })
  const metal = new THREE.MeshStandardMaterial({ color: style === 'klasik' ? 0xb08d57 : style === 'ceviz' ? 0xb8b8bc : 0x1d1d20, metalness: 0.85, roughness: 0.3 })
  const add = (parent, geo, mat, x, y, z) => {
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d)
  // kasa (duvar kalınlığı boyunca) ve pervazlar (iki yüzde, 7 cm)
  const J = 0.035
  for (const sx of [-1, 1]) add(g, B(J, head, T + 0.01), trimMat, sx * (L / 2 - J / 2), head / 2, 0)
  add(g, B(L, J, T + 0.01), trimMat, 0, head - J / 2, 0)
  for (const sz of [-1, 1]) {
    const z = sz * (T / 2 + 0.008)
    for (const sx of [-1, 1]) add(g, B(0.07, head + 0.07, 0.015), trimMat, sx * (L / 2 + 0.035 - J), (head + 0.07) / 2, z)
    add(g, B(L + 0.14 - 2 * J, 0.07, 0.015), trimMat, 0, head + 0.035, z)
  }
  // kanat: menteşe tarafında döner
  const W = L - 2 * J - 0.006
  const H = head - J - 0.012
  const hinge = new THREE.Group()
  hinge.position.set(-L / 2 + J, 0.006, 0)
  hinge.rotation.y = DOOR_OPEN
  g.add(hinge)
  const LT = 0.04
  if (f.tex === 'glass') {
    // siyah ince alüminyum çerçeve + buzlu cam
    for (const sx of [0, 1]) add(hinge, B(0.05, H, LT), trimMat, sx ? W - 0.025 : 0.025, H / 2, 0)
    for (const y of [0.025, H - 0.025]) add(hinge, B(W, 0.05, LT), trimMat, W / 2, y, 0)
    add(hinge, B(W - 0.1, H - 0.1, 0.01), leafMat, W / 2, H / 2, 0).castShadow = false
  } else {
    add(hinge, B(W, H, LT), leafMat, W / 2, H / 2, 0)
    if (style === 'klasik') {
      // dört yükseltilmiş panel (iki yüzde)
      for (const sz of [-1, 1]) for (const [px, py, pw, ph] of [[0.25, 0.62, 0.36, 0.42], [0.75, 0.62, 0.36, 0.42], [0.25, 0.25, 0.36, 0.3], [0.75, 0.25, 0.36, 0.3]]) {
        add(hinge, B(W * pw, H * ph, 0.012), leafMat, W * px, H * py, sz * (LT / 2 + 0.004))
      }
    } else {
      // modern: iki yüzde ince yatay gölge çizgileri
      const groove = new THREE.MeshStandardMaterial({ color: new THREE.Color(f.color).multiplyScalar(0.6), roughness: 0.6 })
      for (const sz of [-1, 1]) for (const y of [H * 0.33, H * 0.66]) add(hinge, B(W - 0.12, 0.004, 0.002), groove, W / 2, y, sz * (LT / 2 + 0.001))
    }
  }
  // menteşeler ve iki yüzde kol (rozet + yatay kol)
  for (const y of [0.25, H / 2, H - 0.25]) add(hinge, B(0.012, 0.09, 0.03), metal, -0.004, y, 0)
  for (const sz of [-1, 1]) {
    const z = sz * (LT / 2 + 0.012)
    add(hinge, new THREE.CylinderGeometry(0.026, 0.026, 0.012, 20), metal, W - 0.07, 1.0, z).rotation.x = Math.PI / 2
    add(hinge, B(0.13, 0.018, 0.018), metal, W - 0.12, 1.0, sz * (LT / 2 + 0.03))
  }
  return g
}

// Çokgeni dışa doğru d kadar genişletir (köşelerde gönye). Oda zemini duvarın ortasına kadar uzasın diye:
// komşu odaların zeminleri duvar altında ve kapı boşluklarında buluşur, arada çim görünmez.
function offsetPolygon(poly, d) {
  const n = poly.length
  const norm = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [(b[1] - a[1]) / L, -(b[0] - a[0]) / L]
  }
  // yön: ilk kenarın normali içeri bakıyorsa tüm normaller ters çevrilir
  const n0 = norm(poly[0], poly[1])
  const mid = [(poly[0][0] + poly[1][0]) / 2, (poly[0][1] + poly[1][1]) / 2]
  const sgn = inPoly([mid[0] + n0[0] * 2, mid[1] + n0[1] * 2], poly) ? -1 : 1
  return poly.map((c, i) => {
    const [a1, b1] = norm(poly[(i - 1 + n) % n], c)
    const [a2, b2] = norm(c, poly[(i + 1) % n])
    const k = Math.min(3, 1 / Math.max(0.2, (1 + a1 * a2 + b1 * b2) / 2)) // gönye uzunluğu (sivri köşede sınırlı)
    const [mx, my] = [(a1 + a2) / 2, (b1 + b2) / 2]
    const ml = Math.hypot(mx, my) || 1
    return [c[0] + (sgn * mx / ml) * d * Math.sqrt(k), c[1] + (sgn * my / ml) * d * Math.sqrt(k)]
  })
}

function buildHouse(a, segments, { wallH = 2.7, style, ceiling = false, ghost = false, wallColor, upper = false, materials, openings = a.openings, frameHex = 0x2b2c30 } = {}) {
  const g = new THREE.Group()
  const m = makeMapper(a)
  const mat = STYLE_MATERIALS[style]
  const head = Math.min(HEAD, wallH - 0.1)
  const wallHex = wallColor ?? mat?.wall ?? 0xf2efe9
  // sıva dokusu: duvar düz plastik gibi görünmesin
  const wallMat = ghost
    ? new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.9, transparent: true, opacity: 0.25 })
    : surfaceMaterial('plaster', wallHex)
  const lintelMat = wallMat
  const glass = new THREE.MeshStandardMaterial({ color: 0x9ec9e6, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.1 })
  const doorStyle = materials?.door || STYLE_DOOR[style] || 'beyaz'
  for (const s of segments) {
    const w = along(s, m, 0, wallH, wallMat)
    w.userData.wall = true // kapı/pencere araçları tıklamayı duvar yüzeyinde bulsun
    g.add(w)
  }
  if (ghost) return g // diğer katlar: yalnızca yarı saydam duvarlar
  // süpürgelik: duvardan 2 mm taşan 8 cm'lik şerit (kalın çıkıntının üst yüzünde gölge kesik çizgi yapıyordu)
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0xe9e7e2, roughness: 0.35 }) // yarı parlak boya, duvardan ayırt edilsin
  for (const s of segments) {
    const sk = along([...s.slice(0, 4), s[4] + 0.004 * m.ppm], m, 0, 0.08, skirtMat)
    sk.castShadow = false // kendi gölgesi 1 cm'lik üst yüzde kesik çizgi (acne) yapıyordu; gölge almaya devam eder
    g.add(sk)
  }
  const frameMat = new THREE.MeshStandardMaterial({ color: frameHex, roughness: 0.4, metalness: frameHex === 0x8a5a36 ? 0 : 0.6 })
  const spotMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3dd, emissiveIntensity: 2 })
  const firstOpening = g.children.length
  for (const o of openings) {
    if (o.kind === 'wall') {
      g.add(along(o.seg, m, 0, wallH, wallMat, false)) // kapatılmış açıklık: tam duvar
      continue
    }
    g.add(along(o.seg, m, head, wallH, lintelMat, false))
    if (o.kind === 'glass') {
      // yerden tavana cam duvar / sürme cam kapı: ince siyah alüminyum kasa, ortada ve ~1,2 m'de bir dikme
      const pane = along([...o.seg.slice(0, 4), Math.max(2, o.seg[4] * 0.12)], m, 0.02, head, glass, false)
      pane.castShadow = false
      g.add(pane)
      const fr = [...o.seg.slice(0, 4), Math.max(3, o.seg[4] * 0.3)]
      g.add(along(fr, m, 0, 0.05, frameMat, false), along(fr, m, head - 0.05, head, frameMat, false))
      const [x1, y1, x2, y2] = o.seg
      const L = Math.hypot(x2 - x1, y2 - y1) / m.ppm
      const n = Math.max(1, Math.round(L / 1.2))
      for (let i = 0; i <= n; i++) {
        const t = i / n
        const px = x1 + (x2 - x1) * t
        const py = y1 + (y2 - y1) * t
        const post = box(0.05, head, Math.max(3, o.seg[4] * 0.3) / m.ppm, frameMat)
        post.position.set(m.x(px), head / 2, m.z(py))
        post.rotation.y = -Math.atan2(y2 - y1, x2 - x1)
        g.add(post)
      }
    } else if (o.kind === 'window') {
      g.add(along(o.seg, m, 0, SILL, lintelMat, false))
      const pane = along([...o.seg.slice(0, 4), Math.max(2, o.seg[4] * 0.15)], m, SILL, head, glass, false)
      pane.castShadow = false
      g.add(pane)
      // antrasit alüminyum doğrama: alt/üst kasa
      const fr = [...o.seg.slice(0, 4), Math.max(3, o.seg[4] * 0.3)]
      g.add(along(fr, m, SILL, SILL + 0.05, frameMat, false), along(fr, m, head - 0.05, head, frameMat, false))
    } else {
      g.add(doorMesh(o.seg, m, head, doorStyle))
    }
  }
  // açıklık parçaları (lento, denizlik, cam, kanat): "Açıklığı değiştir" tıklaması bunlara isabet edebilsin
  g.children.slice(firstOpening).forEach((c) => c.traverse((o) => (o.userData.opening = true)))
  if (upper) return g // üst kat: zemin döşemeden gelir
  // zemin: seçilen malzeme, yoksa stilin dokulu zemini; stil de yoksa odalar ayrı renkte (düz)
  const chosen = material(materials, 'floor')
  const floorMat = chosen ? surfaceMaterial(chosen.tex, chosen.color) : mat ? surfaceMaterial(mat.tex, mat.floor) : null
  // zemin duvar ortasına kadar uzar (yarım kalınlık + 3 cm); hepsi aynı yükseklikte ve dünya koordinatlı UV'de:
  // komşu odalarda doku kesintisiz devam eder, kaymaz
  const grow = (a.wall_thickness_px || 8) / 2 + 0.03 * m.ppm
  a.rooms.forEach((r, i) => {
    if (r.polygon.length < 3) return
    const shape = new THREE.Shape(offsetPolygon(r.polygon, grow).map(([px, py]) => new THREE.Vector2(m.x(px), -m.z(py))))
    // stil seçiliyse odalar aynı zemin malzemesinden, ayırt edilsin diye hafif ton farkıyla
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), floorMat ?? new THREE.MeshStandardMaterial({ color: ROOM_COLORS[i % ROOM_COLORS.length], roughness: 0.8 }))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = FLOOR_Y
    floor.receiveShadow = true
    floor.userData.floor = true
    g.add(floor)
    if (ceiling) {
      // gömme spotlar: odada ~1,8 m arayla ışık diskleri (yanmış gibi parlak; gece lambaları ayrıca ışık verir)
      const xs = r.polygon.map((p) => p[0])
      const ys = r.polygon.map((p) => p[1])
      const step = 1.8 * m.ppm
      for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
        for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
          if (!inPoly([x, y], r.polygon)) continue
          const spot = new THREE.Mesh(new THREE.CircleGeometry(0.045, 20), spotMat)
          spot.rotation.x = Math.PI / 2
          spot.position.set(m.x(x), wallH - 0.002, m.z(y))
          g.add(spot)
        }
      }
    }
  })
  if (ceiling && segments.length) {
    // tavan: evin tamamını örten, gölge düşüren plaka; güneş içeri yalnızca pencerelerden girer
    const f = footprint(m, segments)
    const top = box(f.maxX - f.minX + 2 * f.T, 0.12, f.maxZ - f.minZ + 2 * f.T, new THREE.MeshStandardMaterial({ color: 0xf7f6f3, roughness: 0.95 }))
    top.position.set((f.minX + f.maxX) / 2, wallH + 0.06, (f.minZ + f.maxZ) / 2)
    g.add(top)
  }
  if (!ceiling) {
    // dışarıdan bakışta duvar üstü koyu kesit: maket gibi net, duvar kalınlığı okunur
    const capMat = new THREE.MeshStandardMaterial({ color: 0x3a3b3f, roughness: 0.8 })
    for (const s2 of segments) g.add(along(s2, m, wallH, wallH + 0.01, capMat))
  }
  const size = Math.max(a.width, a.height) / m.ppm
  let groundMat
  if (isReal()) groundMat = pbrMaterial('cim', { repeat: (size * 12) / 3 })
  else {
    groundMat = surfaceMaterial('grass', 0x5d7d40)
    groundMat.map = groundMat.map.clone() // geniş zeminde daha seyrek tekrar (paylaşılan doku bozulmasın)
    groundMat.map.userData = {} // kopya paylaşılmaz: ev yeniden kurulurken bırakılır
    groundMat.map.needsUpdate = true
    groundMat.map.repeat.set(size * 12 / 8, size * 12 / 8)
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size * 12, size * 12), groundMat)
  ground.rotation.x = -Math.PI / 2
  ground.position.y = GROUND_Y
  ground.receiveShadow = true
  ground.userData.floor = true
  g.add(ground)
  return g
}

// katmanlar arası pay: çok yakın düzlemler (2 mm) uzakta titreşip birbirinin içinden görünüyordu (z-fighting)
const FLOOR_Y = 0.012 // oda zemini
const GROUND_Y = -0.04 // arazi çimi
const YARD_Y = -0.02 // bahçe / parsel

const EAVE = 0.5 // saçak taşması (m)
const SLOPE = 0.55 // çatı eğimi (yükselme / yatay, ~%55 ≈ 29°; Türkiye'de kiremit çatı için olağan)
const TILE = 0.3 // kiremit sırası (m)
const PARAPET = 0.6 // düz çatı korkuluk duvarı (m)
const SHED = 0.18 // tek eğimli (modern) çatı eğimi

// Kiremit dokusu (renge göre): her sırada koyu gölge çizgisi ve kaydırmalı derzler
const tileCache = {}
function tiles(hex = 0xa5472e) {
  if (tileCache[hex]) return tileCache[hex]
  const base = new THREE.Color(hex)
  const css = (l, h = 0) => `#${base.clone().offsetHSL(h, 0, l).getHexString()}`
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const x = c.getContext('2d')
  if (!x) return (tileCache[hex] = new THREE.CanvasTexture(c)) // kanvassız ortam (testler)
  let seed = 11
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  // 2 sıra × 4 kiremit; her kiremit yuvarlak (Marsilya/oluklu) gölgeli, sıralar yarım kaydırmalı
  for (let row = 0; row < 2; row++) {
    const y = row * 128
    for (let k = -1; k < 4; k++) {
      const x0 = k * 64 + (row ? 32 : 0)
      const tone = (rnd() - 0.5) * 0.08
      const hue = (rnd() - 0.5) * 0.015
      const grad = x.createLinearGradient(x0, 0, x0 + 64, 0) // yuvarlak kesit: ortası açık, kenarlar koyu
      grad.addColorStop(0, css(-0.14 + tone, hue))
      grad.addColorStop(0.45, css(0.07 + tone, hue))
      grad.addColorStop(1, css(-0.18 + tone, hue))
      x.fillStyle = grad
      x.fillRect(x0, y, 64, 128)
      const sh = x.createLinearGradient(0, y + 96, 0, y + 128) // alt ucunda bir sonraki sıranın gölgesi
      sh.addColorStop(0, 'rgba(0,0,0,0)')
      sh.addColorStop(1, 'rgba(0,0,0,0.35)')
      x.fillStyle = sh
      x.fillRect(x0, y + 96, 64, 32)
    }
  }
  // yıpranma: koyu-açık küçük lekeler
  for (let i = 0; i < 900; i++) {
    x.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)'
    x.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 1 + rnd() * 3)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  t.userData.shared = true
  return (tileCache[hex] = t)
}

// Yağmur oluğu + iniş boruları: saçak kenarlarında yarım boru, köşelerde zemine inen boru (grup yerel ekseninde, y=0 duvar üstü)
function gutters(g, edges, y, wallH, corners) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x5a5c60, metalness: 0.6, roughness: 0.4 })
  for (const [x1, z1, x2, z2] of edges) {
    const len = Math.hypot(x2 - x1, z2 - z1)
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 12, 1, true, 0, Math.PI), mat)
    pipe.material.side = THREE.DoubleSide
    pipe.rotation.set(0, -Math.atan2(z2 - z1, x2 - x1), Math.PI / 2)
    pipe.position.set((x1 + x2) / 2, y - 0.1, (z1 + z2) / 2)
    pipe.castShadow = true
    g.add(pipe)
  }
  // iniş boruları dış duvar köşelerinde, zeminden saçağa
  for (const [x, z] of corners) {
    const down = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, wallH + y, 10), mat)
    down.position.set(x, (y - wallH) / 2 - 0.1, z)
    down.castShadow = true
    g.add(down)
  }
}

// Mahya / kırma çizgisi kiremidi: iki nokta arasında yarım silindir
function ridge(g, p, q, color) {
  const v = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2])
  const len = v.length()
  if (len < 0.05) return
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, len, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.7 }))
  m.position.set((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + 0.04, (p[2] + q[2]) / 2)
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize())
  m.castShadow = true
  g.add(m)
}

// Üçgen listesinden geometri; her yüzün dokusu saçağa paralel sıralar halinde (along: saçak hangi eksende)
function roofSurface(tris) {
  const pos = []
  const uv = []
  for (const { pts, along } of tris) {
    for (const [px, py, pz] of pts) {
      pos.push(px, py, pz)
      // eğik yüzde uzunluk kısalmasın diye yükseklik de v'ye katılır
      uv.push((along === 'x' ? px : pz) / (TILE * 2), (Math.hypot(along === 'x' ? pz : px, py)) / (TILE * 2))
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

// Çatı üstü: güneş panelleri (ön eğimde ya da düz çatıda eğik sıralar) ve baca.
// sl: ön eğimin düzlemi; yEave/zEave saçak çizgisi, tan eğim, panel alanı |x| ≤ xMax, z: zTo..zFrom
function roofExtras(g, sl, extras = {}) {
  if (extras.solar && sl.xMax > 0.6) {
    const cell = new THREE.MeshStandardMaterial({ color: 0x1c2a48, metalness: 0.6, roughness: 0.22 })
    const PW = 1.05
    const PL = 1.7
    // tüm çatıyı kaplamasın: ortada en çok 6×2 panel (tipik konut sistemi ~6 kW)
    const cols = Math.max(1, Math.min(6, Math.floor((2 * sl.xMax) / PW)))
    const a = Math.atan(sl.flat ? 0.36 : sl.tan) // düz çatıda 20° eğik sehpa
    const step = PL * Math.cos(a) + (sl.flat ? 0.8 : 0.05)
    const rows = Math.max(1, Math.min(2, Math.floor((sl.zFrom - sl.zTo) / step)))
    const mid = (sl.zFrom + sl.zTo) / 2
    for (let r = 0; r < rows; r++) {
      const zc = mid + ((rows - 1) / 2 - r) * step
      const y = sl.flat ? sl.yEave + 0.45 : sl.yEave + (sl.zEave - zc) * sl.tan + 0.07
      for (let c = 0; c < cols; c++) {
        const p = box(PW - 0.05, 0.04, PL, cell)
        p.position.set(-((cols - 1) * PW) / 2 + c * PW, y, zc)
        p.rotation.x = a
        g.add(p)
      }
    }
  }
  if (extras.chimney) {
    const ch = box(0.6, 1.8, 0.6, new THREE.MeshStandardMaterial({ color: 0x8c8a86, roughness: 0.95 }))
    const zc = -(sl.zFrom - sl.zTo) / 3
    const base = sl.flat ? sl.yEave : sl.yEave + (sl.zEave - Math.abs(zc)) * sl.tan
    ch.position.set(sl.xMax * 0.5, base + 0.6, zc)
    const cap = box(0.8, 0.08, 0.8, new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.6 }))
    cap.position.set(ch.position.x, base + 1.54, zc)
    g.add(ch, cap)
  }
  return g
}

// Duvarları saran dikdörtgenin üstüne çatı: kırma (4 eğimli yüz), beşik (2 yüz + üçgen alınlık), tek eğimli (modern) ya da korkuluklu düz çatı.
// shortcut: plan L/U biçimliyse de tek dikdörtgen örter; gerçek çatı planı (straight skeleton) gerekirse oraya geçilir
function buildRoof(a, segments, type, wallH, wallColor = 0xf2efe9, roofHex, extras) {
  const g = new THREE.Group()
  if (!type || !segments.length) return g
  const m = makeMapper(a)
  const { minX, maxX, minZ, maxZ, T } = footprint(m, segments) // T: dış duvar yüzüne kadar
  const wide = maxX - minX >= maxZ - minZ
  // yerel eksen: uzun kenar x, kısa kenar z (gerekirse grup 90° döner)
  const long = (wide ? maxX - minX : maxZ - minZ) + 2 * T
  const short = (wide ? maxZ - minZ : maxX - minX) + 2 * T
  g.position.set((minX + maxX) / 2, wallH, (minZ + maxZ) / 2)
  if (!wide) g.rotation.y = Math.PI / 2
  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.9 })

  if (type === 'duz') {
    const slab = box(long, 0.25, short, new THREE.MeshStandardMaterial({ color: 0x8f8d86, roughness: 1 }))
    slab.position.y = 0.125
    g.add(slab)
    for (const [w, d, x, z] of [[long, 0.2, 0, short / 2 - 0.1], [long, 0.2, 0, -short / 2 + 0.1], [0.2, short, long / 2 - 0.1, 0], [0.2, short, -long / 2 + 0.1, 0]]) {
      const p = box(w, PARAPET, d, wallMat)
      p.position.set(x, 0.25 + PARAPET / 2, z)
      g.add(p)
    }
    return roofExtras(g, { flat: true, yEave: 0.25, zEave: short / 2, tan: 0, xMax: long / 2 - 1, zFrom: short / 2 - 0.8, zTo: -short / 2 + 0.8 }, extras)
  }

  const L = long / 2 + EAVE
  const S = short / 2 + EAVE
  const red = !roofHex || roofHex === 0xa5472e
  const roofMat = isReal()
    ? pbrMaterial(red ? 'kiremit' : 'gri_kiremit', { tint: red ? 0xffffff : roofHex, repeat: (TILE * 2) / 2, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ map: tiles(roofHex), roughness: 0.68, side: THREE.DoubleSide })
  const ridgeHex = new THREE.Color(roofHex ?? 0xa5472e).offsetHSL(0, 0, -0.06).getHex()
  const fascia = new THREE.MeshStandardMaterial({ color: 0xf1ede6, roughness: 0.8 })
  if (type === 'tek') {
    // tek eğim kısa kenar boyunca: ön (+z) alçak, arka (-z) yüksek; yanlar ve arka duvar üstü dolgu
    const yLow = -EAVE * SHED
    const yHigh = (short + EAVE) * SHED
    const top = short * SHED
    // modern tek eğim kiremit değil, düz metal (kenet) kaplama
    const metal = new THREE.MeshStandardMaterial({ color: roofHex ?? 0x4a4d52, metalness: 0.45, roughness: 0.5, side: THREE.DoubleSide })
    const roof = new THREE.Mesh(roofSurface([
      { pts: [[-L, yHigh, -S], [L, yHigh, -S], [L, yLow, S]], along: 'x' },
      { pts: [[-L, yHigh, -S], [L, yLow, S], [-L, yLow, S]], along: 'x' },
    ]), metal)
    roof.castShadow = roof.receiveShadow = true
    g.add(roof)
    const tri = new THREE.Shape([new THREE.Vector2(-short / 2, 0), new THREE.Vector2(short / 2, 0), new THREE.Vector2(short / 2, top)])
    for (const x of [-long / 2, long / 2]) {
      const side = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 2 * T || 0.2, bevelEnabled: false }), wallMat)
      side.rotation.y = Math.PI / 2
      side.position.x = x + (x < 0 ? 0 : -2 * T || -0.2)
      side.castShadow = true
      g.add(side)
    }
    for (const [z, y] of [[S, yLow], [-S, yHigh]]) {
      const f = box(2 * L, 0.2, 0.04, fascia)
      f.position.set(0, y - 0.08, z)
      g.add(f)
    }
    return roofExtras(g, { yEave: yLow, zEave: S, tan: SHED, xMax: L - 0.8, zFrom: S - 0.6, zTo: -S + 0.6 }, extras)
  }
  const y0 = -EAVE * SLOPE // saçak ucu duvar üstünün altında kalır
  const h = (short / 2) * SLOPE // mahya, duvar üstünden yükseklik
  const r = type === 'besik' ? L : Math.max(0, L - S) // kırmada mahya kısalır
  const [A, B, C, D] = [[-L, y0, -S], [L, y0, -S], [L, y0, S], [-L, y0, S]]
  const [R1, R2] = [[-r, h, 0], [r, h, 0]]
  const tris = [
    { pts: [A, B, R2], along: 'x' }, { pts: [A, R2, R1], along: 'x' },
    { pts: [D, R1, R2], along: 'x' }, { pts: [D, R2, C], along: 'x' },
  ]
  if (type !== 'besik') tris.push({ pts: [A, R1, D], along: 'z' }, { pts: [B, C, R2], along: 'z' })
  const roof = new THREE.Mesh(roofSurface(tris), roofMat)
  roof.castShadow = true
  roof.receiveShadow = true
  g.add(roof)

  // saçak tahtası: eğimli yüzlerin alt kenarında beyaz alın bandı
  for (const [w, d, x, z] of [[2 * L, 0.04, 0, S], [2 * L, 0.04, 0, -S], ...(type === 'besik' ? [] : [[0.04, 2 * S, L, 0], [0.04, 2 * S, -L, 0]])]) {
    const f = box(w, 0.18, d, fascia)
    f.position.set(x, y0 - 0.06, z)
    g.add(f)
  }
  // mahya ve kırma çizgilerinde kapak kiremidi, saçaklarda oluk ve köşelerde iniş borusu
  ridge(g, R1, R2, ridgeHex)
  if (type !== 'besik') for (const [p, q] of [[A, R1], [D, R1], [B, R2], [C, R2]]) ridge(g, p, q, ridgeHex)
  gutters(g, type === 'besik' ? [[-L, S, L, S], [L, -S, -L, -S]] : [[-L, S, L, S], [L, -S, -L, -S], [L, S, L, -S], [-L, -S, -L, S]], y0 - 0.05, wallH,
    [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => [sx * (long / 2 + 0.08), sz * (short / 2 + 0.08)]))
  // saçak altı (soffit): çatı yüzeyinin altı açık kalmasın
  const soffit = new THREE.Mesh(new THREE.PlaneGeometry(2 * L, 2 * S), new THREE.MeshStandardMaterial({ color: 0xece8e0, roughness: 0.9, side: THREE.DoubleSide }))
  soffit.rotation.x = -Math.PI / 2
  soffit.position.y = y0 - 0.02
  g.add(soffit)
  if (type === 'besik') {
    // alınlık: iki uçta duvarın üstünü mahyaya kadar kapatan üçgen duvar
    const tri = new THREE.Shape([new THREE.Vector2(-short / 2, 0), new THREE.Vector2(short / 2, 0), new THREE.Vector2(0, h)])
    for (const x of [-long / 2, long / 2]) {
      const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 2 * T || 0.2, bevelEnabled: false }), wallMat)
      gable.rotation.y = Math.PI / 2
      gable.position.x = x + (x < 0 ? 0 : -2 * T || -0.2)
      gable.castShadow = true
      g.add(gable)
    }
  }
  return roofExtras(g, { yEave: y0, zEave: S, tan: SLOPE, xMax: type === 'besik' ? L - 0.8 : r + ((L - r) * 0.5) / S - 0.3, // kırmada ön yüz mahyaya doğru daralır
    zFrom: S - 0.5, zTo: 0.5 }, extras)
}

// Duvarların kapladığı dikdörtgen (dünya, m) ve en kalın duvarın yarısı
function footprint(m, segments) {
  const xs = segments.flatMap((s) => [m.x(s[0]), m.x(s[2])])
  const zs = segments.flatMap((s) => [m.z(s[1]), m.z(s[3])])
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    T: Math.max(...segments.map((s) => s[4])) / m.ppm / 2,
  }
}

const SIDE_YARD = 3 // ev ile bahçe duvarı arası (m); ön bahçe (planın altı, +z) havuz için daha geniş
const FRONT_YARD = 7
const GATE = 3.5
const TREE_STEP = 2.2

function sphere(r, color, y) {
  const s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }))
  s.position.y = y
  s.castShadow = true
  return s
}

function cone(r, h, color, y) {
  const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }))
  c.position.y = y
  c.castShadow = true
  return c
}

// Yaprak kümesi: birkaç düzensiz (köşeleri oynatılmış) çok yüzlü, ton farkıyla; tek pürüzsüz küre yerine doğal tepe
function canopy(r, color, y, n = 6, seed = 1) {
  const g = new THREE.Group()
  let sd = seed * 9301 + 49297
  const rnd = () => ((sd = (sd * 16807) % 2147483647) - 1) / 2147483646
  for (let i = 0; i < n; i++) {
    const geo = new THREE.IcosahedronGeometry(r * (0.55 + rnd() * 0.3), 1)
    const pos = geo.attributes.position
    for (let k = 0; k < pos.count; k++) pos.setXYZ(k, pos.getX(k) * (0.85 + rnd() * 0.3), pos.getY(k) * (0.85 + rnd() * 0.3), pos.getZ(k) * (0.85 + rnd() * 0.3))
    geo.computeVertexNormals()
    const tone = new THREE.Color(color).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.08)
    const blob = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: tone, roughness: 0.95 }))
    const a = (i / n) * Math.PI * 2
    const d = i ? r * 0.45 : 0
    blob.position.set(Math.cos(a) * d, y + (i ? (rnd() - 0.3) * r * 0.5 : r * 0.15), Math.sin(a) * d)
    blob.castShadow = blob.receiveShadow = true
    g.add(blob)
  }
  return g
}

// Basit ağaç modelleri: gövde + türüne göre tepe (çam koni, selvi ince koni, palmiye yapraklar, diğerleri küre)
function treeMesh(kind) {
  const g = new THREE.Group()
  const trunkH = { cam: 1.2, selvi: 0.6, palmiye: 4.5, zeytin: 1, meyve: 1.2 }[kind] ?? 1.8
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.18, trunkH, 8),
    new THREE.MeshStandardMaterial({ color: kind === 'palmiye' ? 0x8a6f4e : 0x6b4a32, roughness: 1 }),
  )
  trunk.position.y = trunkH / 2
  trunk.castShadow = true
  g.add(trunk)
  if (kind === 'cam') for (let i = 0; i < 4; i++) g.add(cone(1.2 - i * 0.25, 1.6, new THREE.Color(0x2f5a35).offsetHSL(0, 0, i * 0.02).getHex(), 1.8 + i * 0.75)) // katlı dallar
  else if (kind === 'selvi') g.add(cone(0.45, 5, 0x2d4a2f, 3))
  else if (kind === 'palmiye') {
    for (let i = 0; i < 8; i++) {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.04, 0.35), new THREE.MeshStandardMaterial({ color: 0x3f7d3a, roughness: 0.9 }))
      leaf.geometry.translate(1.1, 0, 0)
      leaf.position.y = trunkH
      leaf.rotation.set(0, (i / 8) * Math.PI * 2, -0.45)
      leaf.castShadow = true
      g.add(leaf)
    }
  } else if (kind === 'zeytin') {
    const c = canopy(1.1, 0x7c8f62, 1.8, 7, 3)
    c.scale.y = 0.75
    g.add(c)
  } else if (kind === 'meyve') {
    g.add(canopy(1.2, 0x4f8a3c, 2.2, 6, 5))
    for (let i = 0; i < 7; i++) {
      const f = sphere(0.1, 0xc8402c, 2.2 + Math.sin(i * 1.7) * 0.6)
      f.position.x = Math.cos(i * 2.4) * 1.05
      f.position.z = Math.sin(i * 2.4) * 1.05
      g.add(f)
    }
  } else g.add(canopy(1.6, 0x4a7d3b, 3, 7, 7))
  return g
}

const FLOWER_COLORS = [0xd94a5a, 0xf2c14e, 0x9b6ad1, 0xf08fb0, 0xf7f3ea, 0xe8743b]

// Çiçek tarhı: toprak şerit + üstünde renkli çiçek kümeleri (sabit sırayla, her yenilemede aynı görünür)
function flowerBed(x, z, w, d) {
  const g = new THREE.Group()
  const soil = box(w, 0.12, d, new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 1 }))
  soil.position.set(x, 0.06, z)
  g.add(soil)
  const leaf = new THREE.MeshStandardMaterial({ color: 0x4e7d3a, roughness: 0.9 })
  const mats = FLOWER_COLORS.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }))
  const n = Math.max(3, Math.round((w * d) / 0.12))
  for (let i = 0; i < n; i++) {
    const px = x + (((i * 0.6180339) % 1) - 0.5) * (w - 0.1)
    const pz = z + (((i * 0.4142136) % 1) - 0.5) * (d - 0.1)
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), leaf)
    bush.position.set(px, 0.17, pz)
    g.add(bush)
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), mats[i % mats.length])
    fl.position.set(px + 0.03, 0.26, pz)
    g.add(fl)
  }
  return g
}

function lounger(x, z, rotY) {
  const g = new THREE.Group()
  const frame = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.5 })
  const pad = new THREE.MeshStandardMaterial({ color: 0xd8d2c6, roughness: 0.95 })
  const base = box(0.7, 0.3, 1.5, frame)
  base.position.set(0, 0.15, 0.2)
  const back = box(0.7, 0.08, 0.7, pad)
  back.position.set(0, 0.5, -0.75)
  back.rotation.x = 0.7
  const seat = box(0.66, 0.08, 1.45, pad)
  seat.position.set(0, 0.34, 0.2)
  g.add(base, back, seat)
  g.position.set(x, 0, z)
  g.rotation.y = rotY
  return g
}

// Bahçe oturma grubu: yuvarlak masa + 4 sandalye, istenirse üstünde kamelya (pergola)
function seatingSet(x, z, withTable, withPergola) {
  const g = new THREE.Group()
  const wood = new THREE.MeshStandardMaterial({ color: 0x9a7350, roughness: 0.65 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.5, metalness: 0.5 })
  if (withTable) {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, 28), wood)
    top.position.y = 0.74
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.25, 0.72, 12), dark)
    leg.position.y = 0.36
    g.add(top, leg)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      const ch = new THREE.Group()
      const seat = box(0.45, 0.05, 0.45, wood)
      seat.position.y = 0.45
      const back = box(0.45, 0.45, 0.05, wood)
      back.position.set(0, 0.7, -0.2)
      const base = box(0.4, 0.43, 0.4, dark)
      base.position.y = 0.215
      ch.add(seat, back, base)
      ch.position.set(Math.sin(a) * 0.95, 0, Math.cos(a) * 0.95)
      ch.rotation.y = a + Math.PI
      g.add(ch)
    }
  }
  if (withPergola) {
    const H = 2.5
    const S = 3.4
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const post = box(0.12, H, 0.12, dark)
      post.position.set((px * S) / 2, H / 2, (pz * S) / 2)
      g.add(post)
    }
    for (let i = 0; i <= 8; i++) {
      const slat = box(S + 0.3, 0.12, 0.06, wood)
      slat.position.set(0, H + 0.06, -S / 2 + (i * S) / 8)
      g.add(slat)
    }
    for (const pz of [-1, 1]) {
      const beam = box(0.1, 0.18, S + 0.3, dark)
      beam.position.set((pz * S) / 2, H - 0.05, 0)
      g.add(beam)
    }
  }
  g.position.set(x, 0, z)
  return g
}

function barbecue(x, z) {
  const g = new THREE.Group()
  const brick = box(1.4, 0.9, 0.6, new THREE.MeshStandardMaterial({ color: 0xb06a4c, roughness: 1 }))
  brick.position.y = 0.45
  const grill = box(0.8, 0.03, 0.45, new THREE.MeshStandardMaterial({ color: 0x222, metalness: 0.8, roughness: 0.4 }))
  grill.position.set(0, 0.92, 0)
  const chimney = box(0.4, 1.4, 0.4, new THREE.MeshStandardMaterial({ color: 0x9c5c40, roughness: 1 }))
  chimney.position.set(0.45, 1.6, -0.05)
  g.add(brick, grill, chimney)
  g.position.set(x, 0, z)
  return g
}

// Evin çevresinde bahçe: çim; istenirse taş bahçe duvarı (önde kapı), çit (çalı), kapıdan eve taş yol, ön bahçede
// havuz + şezlonglar (sağ), oturma grubu/kamelya/barbekü (sol), evin önünde ve yanlarında çiçek tarhı, kenarlarda ağaçlar.
// shortcut: bahçe evi saran dikdörtgen kabul edilir (gerçek arsa sınırı yok); arsa planı gelirse ona göre çizilir
// Evin çevresi (her zaman): parsel çimi (bahçe seçilmediyse), çevre duvarı + metal korkuluk, araç girişi,
// önde kaldırım + asfalt yol + karşı kaldırım, sokak ağaçları ve lambaları, yanlarda ve karşıda komşu evler.
// Ev boş arazide durmasın; ölçüler Türkiye'deki tipik müstakil parsel/sokak (yol 7 m, kaldırım 2 m).
const STREET_W = 7
const WALK_W = 2
const NEIGHBOR_GAP = 5 // parsel sınırı ile komşu ev arası (m)

function neighborHouse(w, d, floors, rotY) {
  const g = new THREE.Group()
  const H = floors * 3
  const wallMat = isReal() ? pbrMaterial('siva', { tint: 0xf1ece2, normalScale: 0.4 }) : new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.9 })
  const body = box(w, H, d, wallMat)
  body.position.y = H / 2
  g.add(body)
  // kırma çatı: 4 yüzlü koni, dikdörtgene ölçeklenir, saçaklı
  const roofMat = isReal() ? pbrMaterial('kiremit', { repeat: 4, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color: 0xa5472e, roughness: 0.8 })
  const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1, true), roofMat)
  roof.rotation.y = Math.PI / 4
  const rh = Math.min(w, d) * 0.28
  roof.scale.set(w + 1, rh, d + 1)
  roof.position.y = H + rh / 2
  roof.castShadow = true
  g.add(roof)
  // pencereler: ön ve arka yüzde koyu cam, beyaz denizlik
  const glass = new THREE.MeshStandardMaterial({ color: 0x23303a, roughness: 0.1, metalness: 0.3 })
  for (let f = 0; f < floors; f++) {
    for (let x = -w / 2 + 1.4; x < w / 2 - 0.8; x += 2.4) {
      for (const sz of [-1, 1]) {
        const win = box(1.2, 1.4, 0.04, glass)
        win.position.set(x, f * 3 + 1.7, sz * (d / 2 + 0.01))
        g.add(win)
      }
    }
  }
  g.rotation.y = rotY
  return g
}

function buildSurroundings(a, segments, garden = {}) {
  const g = new THREE.Group()
  if (!segments.length) return g
  const m = makeMapper(a)
  const f = footprint(m, segments)
  const [x0, x1, z0, z1] = [f.minX - SIDE_YARD, f.maxX + SIDE_YARD, f.minZ - SIDE_YARD, f.maxZ + FRONT_YARD]
  const cx = (x0 + x1) / 2
  const front = f.maxZ + f.T
  const gardenOn = GARDEN_KEYS.some((k) => garden[k]) || (garden.trees ?? []).length > 0
  const paving = (rep) => (isReal() ? pbrMaterial('tas_yol', { repeat: rep }) : new THREE.MeshStandardMaterial({ color: 0xbdb6aa, roughness: 0.9 }))
  const flat = (w, d, x, z, y, mat) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat)
    p.rotation.x = -Math.PI / 2
    p.position.set(x, y, z)
    p.receiveShadow = true
    p.userData.floor = true
    g.add(p)
    return p
  }
  // parsel çimi (bahçe çimi yoksa)
  if (!gardenOn) {
    flat(x1 - x0, z1 - z0, cx, (z0 + z1) / 2, YARD_Y,
      isReal() ? pbrMaterial('cim', { repeat: Math.max(x1 - x0, z1 - z0) / 3, tint: 0xd8f0c8 }) : new THREE.MeshStandardMaterial({ color: 0x6f9a4e, roughness: 1 }))
  }
  // araç girişi: ön cepheden yola, evin solunda 3 m genişlik
  const dx = Math.max(x0 + 2, f.minX + 1.5)
  flat(3, z1 - front, dx, (front + z1) / 2, YARD_Y + 0.008, paving((z1 - front) / 2))
  // çevre duvarı (40 cm) + üstünde siyah metal korkuluk; önde araç ve yaya girişi açık. Bahçe duvarı/çit seçiliyse çizilmez
  if (!garden.wall && !garden.hedge) {
    const wallMat = isReal() ? pbrMaterial('siva', { tint: 0xe6e0d4, normalScale: 0.4 }) : new THREE.MeshStandardMaterial({ color: 0xe6e0d4, roughness: 0.9 })
    const metal = new THREE.MeshStandardMaterial({ color: 0x1f2023, metalness: 0.7, roughness: 0.45 })
    const run = (ax, az, bx, bz) => {
      const L = Math.hypot(bx - ax, bz - az)
      if (L < 0.3) return
      const rot = -Math.atan2(bz - az, bx - ax)
      const seg = (y0, h, t, mat) => {
        const b = box(L, h, t, mat)
        b.position.set((ax + bx) / 2, y0 + h / 2, (az + bz) / 2)
        b.rotation.y = rot
        g.add(b)
      }
      seg(0, 0.4, 0.2, wallMat)
      seg(1.35, 0.04, 0.04, metal) // üst ray
      // dikmeler: tek çizim çağrısında (InstancedMesh), 12 cm arayla
      const n = Math.floor(L / 0.12) + 1
      const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.02, 0.95, 0.02), metal, n)
      const mt = new THREE.Matrix4()
      for (let k = 0; k < n; k++) posts.setMatrixAt(k, mt.makeTranslation(ax + ((bx - ax) * k * 0.12) / L, 0.875, az + ((bz - az) * k * 0.12) / L))
      posts.castShadow = true
      g.add(posts)
    }
    run(x0, z0, x1, z0)
    run(x0, z0, x0, z1)
    run(x1, z0, x1, z1)
    // ön: araç girişi (dx ± 1,5) ve yaya kapısı (ortada 1,2 m) boşlukları
    const gaps = [[dx - 1.6, dx + 1.6], [cx - 0.6, cx + 0.6]].sort((p, q) => p[0] - q[0])
    let from = x0
    for (const [a0, a1] of gaps) {
      if (a0 > from) run(from, z1, Math.min(a0, x1), z1)
      from = Math.max(from, a1)
    }
    if (from < x1) run(from, z1, x1, z1)
    if (!garden.path) flat(1.2, z1 - front, cx, (front + z1) / 2, YARD_Y + 0.008, paving((z1 - front) / 2)) // yaya yolu
  }
  // parsel kenarı boyunca çalılar (gerçek model gelince yerini alır)
  const shrubs = []
  for (let z = z0 + 1.5; z < z1 - 1; z += 3.2) shrubs.push([x0 + 0.7, z], [x1 - 0.7, z])
  for (let x = x0 + 2; x < x1 - 1.5; x += 3.2) shrubs.push([x, z0 + 0.7])
  shrubs.slice(0, 24).forEach(([x, z], i) => {
    const t = withModel(treeMesh('zeytin'), i % 2 ? 'shrub_01' : 'shrub_02', (mdl) => fitModel(mdl, 99, 99, 1.3))
    t.scale.setScalar(isReal() ? 1 : 0.45)
    t.position.set(x, 0, z)
    t.rotation.y = i * 1.7
    g.add(t)
  })
  // yol: kaldırım (bordür taşlı), asfalt, orta şerit, karşı kaldırım
  const len = Math.max(80, (x1 - x0) * 4)
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x3a3b3d, roughness: 0.92 })
  const curb = new THREE.MeshStandardMaterial({ color: 0xb9b6b0, roughness: 0.8 })
  const zs = z1 + WALK_W // yol başlangıcı
  flat(len, WALK_W, cx, z1 + WALK_W / 2, 0.06, paving(len / 2))
  flat(len, STREET_W, cx, zs + STREET_W / 2, YARD_Y, asphalt)
  flat(len, WALK_W, cx, zs + STREET_W + WALK_W / 2, 0.06, paving(len / 2))
  for (const z of [zs, zs + STREET_W]) {
    const c = box(len, 0.15, 0.15, curb)
    c.position.set(cx, 0.06 - 0.075 + 0.04, z)
    g.add(c)
  }
  const dash = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6 })
  for (let x = cx - len / 2 + 1; x < cx + len / 2; x += 6) flat(3, 0.15, x, zs + STREET_W / 2, YARD_Y + 0.004, dash)
  // sokak ağaçları ve lambaları (kaldırımda)
  for (let x = cx - len / 2 + 4; x < cx + len / 2; x += 9) {
    for (const z of [z1 + 0.9, zs + STREET_W + 1.1]) {
      if (Math.abs(x - dx) < 2.5 || Math.abs(x - cx) < 1.5) continue // girişlerin önü boş
      const t = treeMesh('agac')
      t.scale.setScalar(0.8)
      t.position.set(x, 0.06, z)
      g.add(t)
    }
  }
  const pole = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, metalness: 0.6, roughness: 0.5 })
  for (let x = cx - len / 2 + 8.5; x < cx + len / 2; x += 18) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 5, 10), pole)
    p.position.set(x, 2.5, z1 + 1.6)
    p.castShadow = true
    const head = box(0.7, 0.12, 0.25, pole)
    head.position.set(x, 5, z1 + 1.9)
    g.add(p, head)
  }
  // komşu evler: iki yanda ve yolun karşısında (aynı tür müstakil, cepheleri yola bakar)
  const w = Math.min(12, Math.max(8, f.maxX - f.minX))
  const d = Math.min(12, Math.max(8, f.maxZ - f.minZ))
  const zc = (f.minZ + f.maxZ) / 2
  const across = zs + STREET_W + WALK_W + NEIGHBOR_GAP + d / 2
  const spots = [
    [x0 - NEIGHBOR_GAP - w / 2, zc, 2, 0], [x1 + NEIGHBOR_GAP + w / 2, zc, 1, 0],
    [x0 - 2 * NEIGHBOR_GAP - 1.5 * w, zc, 1, 0], [x1 + 2 * NEIGHBOR_GAP + 1.5 * w, zc, 2, 0],
    [cx - w * 0.7 - NEIGHBOR_GAP / 2, across, 2, Math.PI], [cx + w * 0.7 + NEIGHBOR_GAP / 2, across, 1, Math.PI],
  ]
  for (const [x, z, floors, rot] of spots) {
    const h = neighborHouse(w, d, floors, rot)
    h.position.set(x, 0, z)
    g.add(h)
  }
  return g
}

const GARDEN_KEYS = ['pool', 'wall', 'hedge', 'path', 'flowers', 'pergola', 'seating', 'loungers', 'bbq']
function buildGarden(a, segments, garden = {}) {
  const g = new THREE.Group()
  const trees = (garden.trees ?? []).flatMap((t) => Array(t.count).fill(t.kind))
  if (!segments.length || !(GARDEN_KEYS.some((k) => garden[k]) || trees.length)) return g
  const m = makeMapper(a)
  const f = footprint(m, segments)
  const [x0, x1, z0, z1] = [f.minX - SIDE_YARD, f.maxX + SIDE_YARD, f.minZ - SIDE_YARD, f.maxZ + FRONT_YARD]
  const cx = (x0 + x1) / 2
  const front = f.maxZ + f.T // ön cephe
  // bahçe çimi: gerçek çim dokusu (bakımlı, dış zeminden biraz daha yeşil)
  const grassMat = isReal() ? pbrMaterial('cim', { repeat: Math.max(x1 - x0, z1 - z0) / 3, tint: 0xd8f0c8 }) : new THREE.MeshStandardMaterial({ color: 0x6f9a4e, roughness: 1 })
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), grassMat)
  grass.rotation.x = -Math.PI / 2
  grass.position.set(cx, YARD_Y, (z0 + z1) / 2)
  grass.receiveShadow = true
  grass.userData.floor = true
  g.add(grass)

  // sınır: önde kapı boşluklu dört kenar
  // i kadar içeride, t kalınlığında, H yüksekliğinde çevre (önde kapı boşluğu)
  const ring = (i, t, H, mat) => {
    const [a0, a1, b0, b1] = [x0 + i, x1 - i, z0 + i, z1 - i]
    const half = (a1 - a0 - GATE) / 2
    const parts = [
      [a1 - a0, t, cx, b0], [t, b1 - b0, a0, (b0 + b1) / 2], [t, b1 - b0, a1, (b0 + b1) / 2],
      [half, t, a0 + half / 2, b1], [half, t, a1 - half / 2, b1],
    ]
    for (const [w, d, x, z] of parts) {
      const b = box(w, H, d, mat)
      b.position.set(x, H / 2, z)
      g.add(b)
    }
  }
  if (garden.wall) ring(0, 0.25, 1.6, new THREE.MeshStandardMaterial({ color: 0xcbbfa8, roughness: 1 }))
  // çit: gerçek dokuda koyu yeşile boyanmış çim dokusu (yaprak kabartması), yoksa düz yeşil
  if (garden.hedge) ring(garden.wall ? 0.6 : 0.3, 0.6, 1.1, isReal() ? pbrMaterial('cim', { tint: 0x4f7a42, normalScale: 2.5 }) : new THREE.MeshStandardMaterial({ color: 0x3e6b34, roughness: 1 }))
  if (garden.path) {
    const stone = new THREE.MeshStandardMaterial({ color: 0xd6d1c7, roughness: 0.9 })
    for (let z = front + 0.4; z < z1 - 0.2; z += 0.7) {
      const p = box(1.2, 0.04, 0.55, stone)
      p.position.set(cx, 0.02, z + 0.27)
      g.add(p)
    }
  }

  const yardW = (x1 - x0) / 2 - 1.2 // yolun iki yanındaki ön bahçe şeridi
  const pool = garden.pool && { w: Math.max(3, Math.min(8, yardW - 0.6)), d: 3.5, z: front + FRONT_YARD / 2 - 0.3 }
  if (pool) {
    pool.x = cx + 1 + pool.w / 2
    const water = new THREE.Mesh(new THREE.BoxGeometry(pool.w, 0.06, pool.d), new THREE.MeshStandardMaterial({ color: 0x3aa6d8, roughness: 0.05, metalness: 0.1 }))
    water.position.set(pool.x, 0.03, pool.z)
    water.receiveShadow = true
    g.add(water)
    const coping = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.7 })
    const c = 0.35
    const rim = [
      [pool.w + 2 * c, c, pool.x, pool.z - pool.d / 2 - c / 2], [pool.w + 2 * c, c, pool.x, pool.z + pool.d / 2 + c / 2],
      [c, pool.d, pool.x - pool.w / 2 - c / 2, pool.z], [c, pool.d, pool.x + pool.w / 2 + c / 2, pool.z],
    ]
    for (const [w, d, x, z] of rim) {
      const b = box(w, 0.08, d, coping)
      b.position.set(x, 0.04, z)
      g.add(b)
    }
  }
  if (garden.loungers) {
    // havuz varsa önünde, yoksa sağ ön bahçede iki şezlong
    const lz = pool ? pool.z + pool.d / 2 + 1.1 : front + FRONT_YARD / 2
    const lx = pool ? pool.x : cx + 1 + yardW / 2
    g.add(lounger(lx - 0.6, lz, Math.PI), lounger(lx + 0.6, lz, Math.PI))
  }
  const sx = cx - 1 - Math.min(yardW, 4) / 2 - 0.3 // sol ön bahçe
  const sz = front + FRONT_YARD / 2
  if (garden.seating || garden.pergola) g.add(seatingSet(sx, sz, garden.seating, garden.pergola))
  if (garden.bbq) g.add(barbecue(Math.max(x0 + 1.2, sx - 2.8), sz - 1.5))
  if (garden.flowers) {
    // evin önünde (yol hariç) ve yanlarında çiçek tarhı
    const bedL = (f.maxX - f.minX) / 2 - 1
    if (bedL > 0.5) {
      g.add(flowerBed(cx - 0.8 - bedL / 2, front + 0.45, bedL, 0.6), flowerBed(cx + 0.8 + bedL / 2, front + 0.45, bedL, 0.6))
    }
    const sideL = f.maxZ - f.minZ
    g.add(flowerBed(f.minX - f.T - 0.45, (f.minZ + f.maxZ) / 2, 0.6, sideL), flowerBed(f.maxX + f.T + 0.45, (f.minZ + f.maxZ) / 2, 0.6, sideL))
  }

  if (garden.lights) {
    // yol kenarında ve köşelerde alçak bahçe lambaları (köşedekiler gerçekten ışık verir)
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffd27a, emissiveIntensity: 1.6 })
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2f3033, metalness: 0.6, roughness: 0.4 })
    const lamps = [[x0 + 0.8, z0 + 0.8, true], [x1 - 0.8, z0 + 0.8, true], [x0 + 0.8, z1 - 0.8, true], [x1 - 0.8, z1 - 0.8, true]]
    if (garden.path) for (let z = front + 1.2; z < z1 - 0.5; z += 2.4) lamps.push([cx - 0.9, z, false], [cx + 0.9, z, false])
    for (const [x, z, real] of lamps) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.8, 10), postMat)
      post.position.set(x, 0.4, z)
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.18, 14), lampMat)
      head.position.set(x, 0.88, z)
      g.add(post, head)
      if (real) {
        const l = new THREE.PointLight(0xffd59a, 2.5, 7, 2)
        l.position.set(x, 1.1, z)
        g.add(l)
      }
    }
  }

  // ağaç yerleri: bahçe kenarından 1,2 m içeride, arka → yanlar → ön; havuz, oturma alanı ve kapı önü boş kalır
  const i0 = 1.2
  const spots = []
  for (let x = x0 + i0; x <= x1 - i0; x += TREE_STEP) spots.push([x, z0 + i0])
  for (let z = z0 + i0 + TREE_STEP; z <= z1 - i0; z += TREE_STEP) spots.push([x0 + i0, z], [x1 - i0, z])
  for (let x = x0 + i0 + TREE_STEP; x <= x1 - i0 - TREE_STEP; x += TREE_STEP) spots.push([x, z1 - i0])
  const clear = (x, z, ax, az, hw, hd) => Math.abs(x - ax) > hw || Math.abs(z - az) > hd
  const free = spots.filter(([x, z]) => {
    if (Math.abs(z - (z1 - i0)) < 0.1 && Math.abs(x - cx) < GATE / 2 + 1) return false
    if (pool && !clear(x, z, pool.x, pool.z, pool.w / 2 + 1.5, pool.d / 2 + 2.2)) return false
    return !(garden.seating || garden.pergola) || clear(x, z, sx, sz, 2.4, 2.4)
  })
  const n = Math.min(trees.length, free.length)
  for (let i = 0; i < n; i++) {
    const [x, z] = free[Math.floor((i * free.length) / n)] // eşit aralıklı
    const t = withModel(treeMesh(trees[i]), TREE_MODEL[trees[i]], (mdl) => fitModel(mdl, 99, 99, TREE_H[trees[i]] / 1.15))
    t.position.set(x, 0, z)
    t.rotation.y = i * 1.3
    g.add(t)
  }
  return g
}

const RISER = 0.175 // basamak yüksekliği (m)
const TREAD = 0.28 // basamak genişliği (m)
const STAIR_W = 1.0
const LIFT = 1.6 // asansör kuyusu (m)

// Merdiven yeri: en büyük odanın bir duvarı boyunca, odanın uzun ekseninde (dünya, m)
function stairPlan(a, m, floorH, openings = a.openings) {
  const room = [...a.rooms].filter((r) => r.polygon.length >= 3).sort((p, q) => q.area_px - p.area_px)[0]
  if (!room) return null
  const xs = room.polygon.map((p) => m.x(p[0]))
  const zs = room.polygon.map((p) => m.z(p[1]))
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const steps = Math.ceil(floorH / RISER)
  const W = STAIR_W
  // aday: odanın dört duvarı boyunca; kapı/pencere önünü kapatan ya da sığmayan aday elenir
  const cands = [
    { alongX: true, x: x0 + 0.2, z: z0 + 0.2 }, { alongX: true, x: x0 + 0.2, z: z1 - 0.2 - W },
    { alongX: false, x: x0 + 0.2, z: z0 + 0.2 }, { alongX: false, x: x1 - 0.2 - W, z: z0 + 0.2 },
  ].map((c) => {
    const len = Math.min(steps * TREAD, (c.alongX ? x1 - x0 : z1 - z0) - 0.4)
    const [rx0, rx1, rz0, rz1] = c.alongX ? [c.x, c.x + len, c.z, c.z + W] : [c.x, c.x + W, c.z, c.z + len]
    const blockedBy = openings.filter((o) => {
      const ox = m.x((o.seg[0] + o.seg[2]) / 2)
      const oz = m.z((o.seg[1] + o.seg[3]) / 2)
      return ox > rx0 - 0.6 && ox < rx1 + 0.6 && oz > rz0 - 0.6 && oz < rz1 + 0.6
    }).length
    return { ...c, len, score: blockedBy * 10 + (len < steps * TREAD ? 5 : 0) } // kısa kalan merdiven (dik) ikinci tercih
  })
  const best = cands.reduce((p, q) => (q.score < p.score ? q : p))
  return { x: best.x, z: best.z, alongX: best.alongX, len: best.len, steps, w: W, room: [x0, x1, z0, z1] }
}

// Düz tek kollu merdiven: 6 cm meşe basamaklar (alt yüzü açık), siyah çelik taşıyıcı, cam korkuluk ve tutamak.
// reverse: kol ters yönde çıkar (üçüncü kat için zikzak)
function stairMesh(st, floorH, reverse = false) {
  const g = new THREE.Group()
  const oak = new THREE.MeshStandardMaterial({ color: 0xb08a62, roughness: 0.55 })
  const steel = new THREE.MeshStandardMaterial({ color: 0x1d1e21, metalness: 0.7, roughness: 0.4 })
  const run = st.len / st.steps
  const rise = floorH / st.steps
  const at = (d) => (reverse ? st.len - d : d) // kolun başından uzaklık → merdiven ekseninde konum
  for (let i = 0; i < st.steps; i++) {
    const tread = box(st.alongX ? run + 0.02 : st.w, 0.06, st.alongX ? st.w : run + 0.02, oak)
    const along = at((i + 0.5) * run)
    tread.position.set(st.x + (st.alongX ? along : st.w / 2), rise * (i + 1) - 0.03, st.z + (st.alongX ? st.w / 2 : along))
    g.add(tread)
  }
  const slope = Math.atan2(floorH, st.len) * (reverse ? -1 : 1)
  const L = Math.hypot(st.len, floorH)
  // taşıyıcı (duvar tarafında ve açık tarafta) ve açık tarafta cam korkuluk + çelik tutamak
  for (const side of [0.05, st.w - 0.05]) {
    const beam = st.alongX ? box(L, 0.22, 0.04, steel) : box(0.04, 0.22, L, steel)
    beam.position.set(st.x + (st.alongX ? st.len / 2 : side), floorH / 2 - 0.05, st.z + (st.alongX ? side : st.len / 2))
    if (st.alongX) beam.rotation.z = slope
    else beam.rotation.x = -slope
    g.add(beam)
  }
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd9e6, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.1 })
  const rail = st.alongX ? box(L, 0.9, 0.015, glass) : box(0.015, 0.9, L, glass)
  rail.castShadow = false
  rail.position.set(st.x + (st.alongX ? st.len / 2 : st.w), floorH / 2 + 0.5, st.z + (st.alongX ? st.w : st.len / 2))
  const hand = st.alongX ? box(L, 0.04, 0.05, steel) : box(0.05, 0.04, L, steel)
  hand.position.set(rail.position.x, floorH / 2 + 0.97, rail.position.z)
  for (const r of [rail, hand]) {
    if (st.alongX) r.rotation.z = slope
    else r.rotation.x = -slope
    g.add(r)
  }
  return g
}

// Döşemedeki merdiven boşluğunun korkuluğu (üst katta, varış ucu açık): cam + tutamak
function holeRail(st, y, openEnd) {
  const g = new THREE.Group()
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd9e6, transparent: true, opacity: 0.28, roughness: 0.05 })
  const steel = new THREE.MeshStandardMaterial({ color: 0x1d1e21, metalness: 0.7, roughness: 0.4 })
  for (const [x1, z1, x2, z2] of holeRailLines(st, openEnd)) {
    const L = Math.hypot(x2 - x1, z2 - z1)
    const rot = -Math.atan2(z2 - z1, x2 - x1)
    for (const [h, t, mat, yy] of [[0.9, 0.015, glass, 0.45], [0.04, 0.05, steel, 0.97]]) {
      const b = box(L, h, t, mat)
      b.position.set((x1 + x2) / 2, y + yy, (z1 + z2) / 2)
      b.rotation.y = rot
      b.castShadow = mat !== glass
      g.add(b)
    }
  }
  return g
}

// boşluğun kenarları (dünya, m): uzun açık kenar + varış olmayan uç (duvar tarafı zaten duvar)
function holeRailLines(st, openEnd) {
  const [x0, z0] = [st.x, st.z]
  const [x1, z1] = st.alongX ? [st.x + st.len, st.z + st.w] : [st.x + st.w, st.z + st.len]
  const lines = st.alongX ? [[x0, z1, x1, z1]] : [[x1, z0, x1, z1]]
  // kapalı uç: varış ucunun karşısı (openEnd: 'high' = kolun bittiği uç, 'low' = başladığı uç)
  if (st.alongX) lines.push(openEnd === 'high' ? [x0, z0, x0, z1] : [x1, z0, x1, z1])
  else lines.push(openEnd === 'high' ? [x0, z0, x1, z0] : [x0, z1, x1, z1])
  return lines
}

// Asansör yeri: merdivenin bittiği uçtan sonra (sığmazsa merdivenin yanına)
function liftPlan(st) {
  const [x0, x1, z0, z1] = st.room
  if (st.alongX) {
    const x = st.x + st.len + 0.3
    return x + LIFT <= x1 ? { x, z: z0 + 0.2 } : { x: st.x, z: Math.min(z1 - LIFT, st.z + st.w + 0.3) }
  }
  const z = st.z + st.len + 0.3
  return z + LIFT <= z1 ? { x: x0 + 0.2, z } : { x: Math.min(x1 - LIFT, st.x + st.w + 0.3), z: st.z }
}

// Asansör: metal çerçeveli cam kuyu + kabin; bütün katlar boyunca
function liftMesh(lp, totalH) {
  const g = new THREE.Group()
  const frame = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, metalness: 0.85, roughness: 0.3 })
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd9e6, transparent: true, opacity: 0.25, roughness: 0.05 })
  for (const [dx, dz] of [[0, 0], [LIFT, 0], [0, LIFT], [LIFT, 0 + LIFT]]) {
    const post = box(0.08, totalH, 0.08, frame)
    post.position.set(lp.x + dx, totalH / 2, lp.z + dz)
    g.add(post)
  }
  const shaft = box(LIFT, totalH, LIFT, glass)
  shaft.position.set(lp.x + LIFT / 2, totalH / 2, lp.z + LIFT / 2)
  shaft.castShadow = false
  g.add(shaft)
  const cabin = box(LIFT - 0.2, 2.2, LIFT - 0.2, new THREE.MeshStandardMaterial({ color: 0xd9d6d0, metalness: 0.6, roughness: 0.35 }))
  cabin.position.set(lp.x + LIFT / 2, 1.1, lp.z + LIFT / 2)
  g.add(cabin)
  return g
}

// Döşeme: evin ayak izi, merdiven ve asansör boşluklu
function slabMesh(f, holes, y, mat) {
  const shape = new THREE.Shape()
  const [x0, x1, z0, z1] = [f.minX - f.T, f.maxX + f.T, f.minZ - f.T, f.maxZ + f.T]
  // şekil (x, -z) düzleminde; x ekseni etrafında -90° döndürülünce zemine yatar
  shape.moveTo(x0, -z0)
  shape.lineTo(x1, -z0)
  shape.lineTo(x1, -z1)
  shape.lineTo(x0, -z1)
  for (const [hx0, hz0, hx1, hz1] of holes) {
    const h = new THREE.Path()
    h.moveTo(hx0, -hz0)
    h.lineTo(hx0, -hz1)
    h.lineTo(hx1, -hz1)
    h.lineTo(hx1, -hz0)
    shape.holes.push(h)
  }
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: SLAB, bevelEnabled: false }), mat ?? new THREE.MeshStandardMaterial({ color: 0xe6e2da, roughness: 0.9 }))
  slab.rotation.x = -Math.PI / 2
  slab.position.y = y - SLAB
  slab.castShadow = slab.receiveShadow = true
  return slab
}

// Plansız üst katlar (dubleks/tripleks): zemin katın duvarları kopyalanır, araya boşluklu döşeme, merdiven ve istenirse asansör.
// shortcut: üst kat zemin katla aynı; farklı üst kat planı varsa "Kat ekle" ile yüklenir
// showUpper: üst katlar yalnızca Yörünge'de (tepeden ve yürürken zemin kat görünsün)
function buildUpperFloors(a, segments, { extra = 0, lift = false, wallH, showUpper, layouts = [], capTop = false, ...houseOpts }) {
  const g = new THREE.Group()
  if ((!extra && !lift) || !segments.length) return g
  const m = makeMapper(a)
  const floorH = wallH + SLAB
  const st = stairPlan(a, m, floorH, layouts[0]?.openings)
  if (!st) return g
  const lp = lift ? liftPlan(st) : null
  if (extra) g.add(stairMesh(st, floorH))
  if (lp) g.add(liftMesh(lp, floorH * extra + wallH))
  if (!showUpper) return g
  const f = footprint(m, segments)
  const holes = [st.alongX ? [st.x, st.z, st.x + st.len, st.z + st.w] : [st.x, st.z, st.x + st.w, st.z + st.len]]
  if (lp) holes.push([lp.x, lp.z, lp.x + LIFT, lp.z + LIFT])
  for (let k = 1; k <= extra; k++) {
    // üst katın zemini: zemin kattakiyle aynı kaplama (seçilen malzeme ya da stilin zemini)
    const chosen = material(houseOpts.materials, 'floor')
    const sm = STYLE_MATERIALS[houseOpts.style]
    g.add(slabMesh(f, holes, k * floorH, chosen ? surfaceMaterial(chosen.tex, chosen.color) : sm ? surfaceMaterial(sm.tex, sm.floor) : null))
    const lay = layouts[k] ?? { segments, openings: a.openings }
    const upper = buildHouse(a, lay.segments, { ...houseOpts, wallH, upper: true, openings: lay.openings })
    upper.position.y = k * floorH
    g.add(upper)
    // varış ucu: kol 0 ileri (yüksek uçta biter), kol 1 geri (alçak uçta biter)…
    g.add(holeRail(st, k * floorH, (k - 1) % 2 ? 'low' : 'high'))
    if (k < extra) {
      const s2 = stairMesh(st, floorH, k % 2 === 1)
      s2.position.y = k * floorH
      g.add(s2)
    }
  }
  if (capTop) {
    // yürürken en üst katın tavanı (çatı yalnızca Yörünge'de çizilir)
    const top = box(f.maxX - f.minX + 2 * f.T, 0.12, f.maxZ - f.minZ + 2 * f.T, new THREE.MeshStandardMaterial({ color: 0xf7f6f3, roughness: 0.95 }))
    top.position.set((f.minX + f.maxX) / 2, extra * floorH + wallH + 0.06, (f.minZ + f.maxZ) / 2)
    g.add(top)
  }
  return g
}

const TREE_H = { agac: 6, zeytin: 2.6, meyve: 3, cam: 9, selvi: 8 } // gerçek ağaç modelinin boyu (m)

// Yer tutucu (kodla çizilen model) hemen görünür; gerçek glTF model yüklenince onun yerini alır.
// Yüklenemezse (varlıklar indirilmemiş) yer tutucu kalır.
function withModel(placeholder, id, fit, after) {
  if (!id || !isReal()) return placeholder
  const holder = new THREE.Group()
  holder.add(placeholder)
  loadModel(id).then((mdl) => {
    if (!mdl) return
    disposeGroup(placeholder)
    holder.remove(placeholder)
    const fitted = fit(mdl)
    holder.add(fitted)
    after?.(fitted)
  })
  return holder
}

function buildFurniture(a, items, selected, materials) {
  const finishes = { cabinet: material(materials, 'cabinet'), counter: material(materials, 'counter') }
  const g = new THREE.Group()
  const m = makeMapper(a)
  items.forEach((it, i) => {
    const c = catalogItem(it.type)
    if (!c) return
    const model = MODEL_OF[it.type]
    const obj = withModel(furnitureMesh(c, i === selected, finishes), model?.[0], (mdl) => fitModel(mdl, c.w / 100, c.d / 100, c.h / 100, model[1]), (fitted) => {
      fitted.traverse((o) => (o.userData.furniture = i))
      if (i === selected) fitted.add(new THREE.BoxHelper(fitted, 0x8b5cf6)) // seçili gerçek model: mor çerçeve
    })
    obj.position.set(m.x(it.x), FLOOR_Y + 0.002, m.z(it.y))
    obj.rotation.y = -((it.rot ?? 0) * Math.PI) / 180
    obj.scale.setScalar(it.s ?? 1) // kullanıcı büyüttü/küçülttüyse
    obj.traverse((o) => (o.userData.furniture = i)) // tıklama hangi parçaya gelirse gelsin eşyayı bulsun
    g.add(obj)
  })
  return g
}

const TOUR_STEP = 0.25 // tur yolu ızgarası (m)
const TOUR_SPEED = 0.9 // yürüyüş hızı (m/sn)
const TOUR_ORBIT_S = 8 // dışarıdan bir tur (sn)
const TOUR_MAX_WALK_S = 50 // uzun evlerde hız artar, video ~1 dk'yı geçmez

// Tur yolu: en büyük odadan başlayıp en yakın odaya, kapılardan geçerek (ızgarada BFS) tüm odaları dolaşır.
// Döner: yürüyüş parçaları [[[x, z], ...], ...] (metre). Kapıyla bağlı olmayan odaya kesmeyle geçilir,
// orada birkaç metre dolaşılır (planda kapı boşluğu yoksa da video boş kalmasın).
function tourPath(a, colliders, rooms) {
  const m = makeMapper(a)
  const W = Math.ceil(a.width / m.ppm / TOUR_STEP)
  const H = Math.ceil(a.height / m.ppm / TOUR_STEP)
  const cx = (i) => m.x(0) + (i + 0.5) * TOUR_STEP
  const cz = (j) => m.z(0) + (j + 0.5) * TOUR_STEP
  const xs = colliders.flatMap((c) => [c[0], c[2]])
  const zs = colliders.flatMap((c) => [c[1], c[3]])
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const free = new Uint8Array(W * H)
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const [x, z] = [cx(i), cz(j)]
      free[j * W + i] = x > minX && x < maxX && z > minZ && z < maxZ && !blocked(colliders, x, z) ? 1 : 0
    }
  }
  const cellOf = (x, z) => {
    let best = -1
    let bd = Infinity
    for (let k = 0; k < free.length; k++) {
      if (!free[k]) continue
      const d = Math.hypot(cx(k % W) - x, cz(Math.floor(k / W)) - z)
      if (d < bd) [best, bd] = [k, d]
    }
    return best
  }
  const bfs = (from) => {
    const prev = new Int32Array(W * H).fill(-2)
    prev[from] = -1
    const q = [from]
    for (let h = 0; h < q.length; h++) {
      const k = q[h]
      const [i, j] = [k % W, Math.floor(k / W)]
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const [ni, nj] = [i + di, j + dj]
        const n = nj * W + ni
        if (ni < 0 || nj < 0 || ni >= W || nj >= H || !free[n] || prev[n] !== -2) continue
        if (di && dj && !(free[j * W + ni] && free[nj * W + i])) continue // duvar köşesinden çaprazlama sızılmasın
        prev[n] = k
        q.push(n)
      }
    }
    return prev
  }
  const targets = [...new Set(rooms.map(({ r }) => cellOf(m.x(r.center[0] * a.width), m.z(r.center[1] * a.height))).filter((k) => k >= 0))]
  if (!targets.length) return []
  const trace = (prev, from, to) => {
    const seg = []
    for (let c = to; c !== from; c = prev[c]) seg.push(c)
    return seg.reverse()
  }
  // bağlantısız odada: merkezden ~3 m ötedeki ulaşılabilir hücreye yürü
  const wander = (from, prev) => {
    let best = from
    let bd = 0
    for (let k = 0; k < prev.length; k++) {
      if (prev[k] === -2) continue
      const d = Math.hypot(cx(k % W) - cx(from % W), cz(Math.floor(k / W)) - cz(Math.floor(from / W)))
      if (d > bd && d <= 3) [best, bd] = [k, d]
    }
    return [from, ...trace(prev, from, best)]
  }
  const chains = []
  let cur = targets[0]
  let cells = [cur]
  const left = new Set(targets.slice(1))
  for (;;) {
    const prev = bfs(cur)
    const steps = (k) => trace(prev, cur, k).length
    const reach = [...left].filter((k) => prev[k] !== -2)
    if (reach.length) {
      const next = reach.reduce((b, k) => (steps(k) < steps(b) ? k : b))
      cells.push(...trace(prev, cur, next))
      left.delete(next)
      cur = next
      continue
    }
    if (cells.length < 4) cells = wander(cells[0], bfs(cells[0]))
    chains.push(cells)
    if (!left.size) break
    cur = left.values().next().value // kesme: sıradaki bağlantısız oda
    left.delete(cur)
    cells = [cur]
  }
  return chains.filter((c) => c.length > 1).map((c) => {
    let pts = c.map((k) => [cx(k % W), cz(Math.floor(k / W))])
    // Chaikin yumuşatma: ızgara köşeleri yerine akıcı kamera yolu
    for (let n = 0; n < 3 && pts.length > 2; n++) {
      const out = [pts[0]]
      for (let k = 0; k < pts.length - 1; k++) {
        const [p, q] = [pts[k], pts[k + 1]]
        out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]])
      }
      out.push(pts[pts.length - 1])
      pts = out
    }
    return pts
  })
}

// Yol üzerinde s metre ilerideki nokta (cum: noktalara kadar birikmiş uzunluk)
function pointAt(pts, cum, s) {
  const k = Math.max(0, cum.findIndex((c) => c >= s) - 1)
  const [p, q] = [pts[k], pts[Math.min(k + 1, pts.length - 1)]]
  const t = cum[k + 1] > cum[k] ? Math.min(1, Math.max(0, (s - cum[k]) / (cum[k + 1] - cum[k]))) : 0
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
}

// sunCfg: gündüzde gerçek güneş yönü (şehir, ay, saat, planın kuzeyi); yoksa sabit hazır açı
// indoor: yürüyüşte tavan var; gökyüzü ışığı içeri her yerden değil pencerelerden girer, ortam ışığı kısılır
function buildLights(a, lighting, wallH = 2.7, sunCfg = null, indoor = false) {
  const g = new THREE.Group()
  const L = LIGHTS[lighting] ?? LIGHTS.gunduz
  const hemi = new THREE.HemisphereLight(...L.hemi)
  if (indoor) hemi.intensity *= 0.8
  g.add(hemi)
  const sun = new THREE.DirectionalLight(L.sun[0], L.sun[1])
  sun.position.set(...L.sun[2])
  if (sunCfg && lighting === 'gunduz') {
    const v = sunVector(sunCfg, 25)
    sun.position.set(...v.pos)
    sun.intensity = L.sun[1] * Math.min(1, Math.max(0, v.elevation / 20)) // ufka yakın güneş zayıf, altındaysa yok
  }
  sun.castShadow = true
  const m = makeMapper(a)
  const wl = WINDOW_LIGHT[lighting]
  if (wl) {
    // her pencerenin dışından içeri bakan, gölge düşüren geniş spot: gökten gelen gün ışığı.
    // Gölgeli olduğu için yalnızca pencerenin açtığı yerden girer, duvarların ardındaki odalara sızmaz.
    const head = Math.min(HEAD, wallH - 0.1)
    for (const o of a.openings.filter((x) => x.kind === 'window').slice(0, MAX_WINDOW_LIGHTS)) {
      const [x1, y1, x2, y2, t] = o.seg
      const Lpx = Math.hypot(x2 - x1, y2 - y1) || 1
      const [nx, ny] = [-(y2 - y1) / Lpx, (x2 - x1) / Lpx] // pencereye dik birim vektör (px)
      const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2]
      const off = t / 2 + 6
      const inRoom = (px, py) => a.rooms.some((r) => r.polygon.length >= 3 && inPoly([px, py], r.polygon))
      const side = inRoom(mx + nx * off, my + ny * off) ? 1 : inRoom(mx - nx * off, my - ny * off) ? -1 : 0
      if (!side) continue
      const out = t / 2 + 0.4 * m.ppm // pencerenin 40 cm dışından
      const sl = new THREE.SpotLight(wl[0], wl[1], 9, Math.PI / 2.6, 1, 2)
      sl.position.set(m.x(mx - side * nx * out), head, m.z(my - side * ny * out))
      sl.target.position.set(m.x(mx + side * nx * 2 * m.ppm), 0, m.z(my + side * ny * 2 * m.ppm))
      sl.castShadow = true
      sl.shadow.mapSize.set(512, 512)
      sl.shadow.bias = -0.002
      sl.shadow.normalBias = 0.06 // düşük çözünürlüklü harita: yüzeylerde çizgili gölge (acne) olmasın
      g.add(sl, sl.target)
    }
  }
  const ext = Math.max(a.width, a.height) / (a.scale_px_per_cm * 100)
  Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 0.1, far: 80 })
  sun.shadow.mapSize.set(4096, 4096) // içeride pencere gölgesi keskin kalsın
  sun.shadow.bias = -0.0002
  sun.shadow.normalBias = 0.03 // duvar diplerinde ve köşelerde ışık sızması (peter panning / acne) olmasın
  g.add(sun)
  if (L.lamps) {
    for (const r of a.rooms) {
      const lamp = new THREE.PointLight(0xffd9a0, L.lamps, 7, 2)
      // gölgeli: lamba ışığı duvarın arkasındaki odaya geçmesin
      lamp.castShadow = true
      lamp.shadow.mapSize.set(256, 256)
      lamp.shadow.bias = -0.002
      lamp.shadow.normalBias = 0.05
      lamp.position.set(m.x(r.center[0] * a.width), wallH - 0.3, m.z(r.center[1] * a.height))
      g.add(lamp)
    }
  }
  // gökyüzü: güneşin konumuna göre renklenen atmosfer (gündüz mavi, gün batımında turuncu ufuk); gecede düz koyu renk
  let sky = null
  if (lighting !== 'gece') {
    sky = new Sky()
    sky.scale.setScalar(150) // kamera uzak sınırı (200 m) içinde kalsın; gökyüzü yalnızca yöne bakar
    const u = sky.material.uniforms
    // düşük bulanıklık + yüksek Rayleigh: ACES ton eşlemede beyaza kaçmayan, koyu mavi gök
    u.turbidity.value = lighting === 'gun_batimi' ? 6 : 1.4
    u.rayleigh.value = lighting === 'gun_batimi' ? 2.2 : 3
    u.mieCoefficient.value = 0.003
    u.cloudCoverage.value = 0.3
    u.mieDirectionalG.value = 0.85
    u.sunPosition.value.copy(sun.position).normalize()
    // Sky'ın çıktısı ton eşlemede beyaza doyuyordu (ölçüldü: 0,42'de bile ~245 gri); 0,05 ile mavi gök
    sky.material.fragmentShader = sky.material.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * 0.05, 1.0 );')
    g.add(sky)
  }
  return { group: g, bg: L.bg, env: L.env, sky: Boolean(sky) }
}

export default function Viewer3D({
  analysis, segments, lighting, setLighting, lightingOptions, furniture = [], setFurniture, placeType, onRenderView, onRenderRooms, roomNames = {}, readOnly,
  initialMode = 'orbit', materialStyle, wallHeight = 270, setWallHeight, floors, projectId, roof, roofColor, wallColor, garden, extraFloors = 0, elevator = false, materials, sun, setSun, onOpening, onPanos, activeFloor = 0, groundFurniture, floorFurniture, floorEdits, frameColor, onLevel,
}) {
  const wallH = wallHeight / 100
  const [showFloors, setShowFloors] = useState(false)
  const host = useRef(null)
  const three = useRef(null)
  const mini = useRef(null)
  const [mode, setMode] = useState(initialMode)
  const [selected, setSelected] = useState(null)
  const furnish = Boolean(setFurniture)
  const latest = useRef({})
  const pendingRooms = useRef(false)
  const [real, setReal] = useState(isReal())
  useEffect(() => {
    assetsReady.then((ok) => setReal(Boolean(ok)))
  }, [])
  const [tourMsg, setTourMsg] = useState('')
  const touring = tourMsg.startsWith('Tur videosu kaydediliyor')
  const [capturing, setCapturing] = useState(false)
  // olay dinleyicileri güncel değerleri okusun (render sırasında ref yazılmaz)
  useEffect(() => {
    latest.current = { furniture, setFurniture, placeType, selected, mode, wallH, onOpening, floorY: mode !== 'top' ? activeFloor * (wallH + SLAB) : 0, onLevel }
  })

  // Kurulum: renderer, kameralar, kontroller, animasyon döngüsü (bir kez)
  useEffect(() => {
    const el = host.current
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }) // açıdan render için kanvas okunabilsin
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    // sinema tonu + yansıma ortamı: malzemeler düz plastik yerine gerçekçi görünür
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    const persp = new THREE.PerspectiveCamera(55, 1, 0.05, 200)
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
    const orbit = new OrbitControls(persp, renderer.domElement)
    orbit.enableDamping = true
    orbit.maxPolarAngle = Math.PI / 2 - 0.05
    const topControls = new OrbitControls(ortho, renderer.domElement)
    topControls.enableRotate = false
    topControls.screenSpacePanning = true
    const look = { yaw: 0, pitch: 0, from: null }
    const aim = () => persp.quaternion.setFromEuler(new THREE.Euler(look.pitch, look.yaw, 0, 'YXZ'))
    const lookDown = (e) => {
      if (latest.current.mode === 'walk') look.from = [e.clientX, e.clientY]
    }
    const lookMove = (e) => {
      if (!look.from || state.furnDrag) return
      look.yaw -= (e.clientX - look.from[0]) * LOOK_SPEED
      look.pitch = Math.max(-1.2, Math.min(1.2, look.pitch - (e.clientY - look.from[1]) * LOOK_SPEED))
      look.from = [e.clientX, e.clientY]
      aim()
    }
    const lookUp = () => {
      look.from = null
    }
    renderer.domElement.addEventListener('pointerdown', lookDown)
    window.addEventListener('pointermove', lookMove)
    window.addEventListener('pointerup', lookUp)
    const keys = new Set()
    // yazı alanındayken (oda adı vb.) tuşlar yürütmesin
    const kd = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return
      keys.add(e.code)
      const lp = state.lift
      if (lp && latest.current.mode === 'walk' && (e.code === 'KeyE' || e.code === 'KeyQ')) {
        const { x, z } = persp.position
        if (x > lp.x && x < lp.x + LIFT && z > lp.z && z < lp.z + LIFT) {
          const top = state.collidersByFloor.length - 1
          const lvl = Math.min(top, Math.max(0, Math.round(state.footY / state.floorH) + (e.code === 'KeyE' ? 1 : -1)))
          state.footY = lvl * state.floorH
        }
      }
    }
    const ku = (e) => keys.delete(e.code)
    window.addEventListener('keydown', kd)
    window.addEventListener('keyup', ku)
    const houseG = new THREE.Group()
    const furnG = new THREE.Group()
    const lightG = new THREE.Group()
    const floorsG = new THREE.Group()
    scene.add(houseG, furnG, lightG, floorsG)
    // ortam kapanması (GTAO): köşelerde, eşya altında ve duvar diplerinde yumuşak gölge; sahne "plastik" görünmesin.
    // Yalnızca perspektif kamerada (tepeden ortografik görünüm düz çizilir).
    const composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(scene, persp))
    const gtao = new GTAOPass(scene, persp, 1, 1)
    gtao.blendIntensity = 0.9
    gtao.updateGtaoMaterial({ radius: 0.5, distanceFallOff: 1, thickness: 1 })
    composer.addPass(gtao)
    composer.addPass(new OutputPass())
    const draw = (cam) => (cam === persp ? composer.render() : renderer.render(scene, cam))
    const state = { renderer, scene, persp, ortho, orbit, topControls, look, aim, houseG, furnG, lightG, floorsG, keys, frame: 0, extent: 10, furnDrag: false, colliders: null, draw, gtao, footY: 0, shownLevel: 0 }
    three.current = state
    if (import.meta.env.DEV) window.__pv3d = state // geliştirmede tarayıcı konsolundan sahneyi incelemek için

    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h)
      composer.setSize(w, h)
      persp.aspect = w / h
      persp.updateProjectionMatrix()
      const e = state.extent * 0.6
      Object.assign(ortho, { left: -e * (w / h), right: e * (w / h), top: e, bottom: -e })
      ortho.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const clock = new THREE.Clock()
    const fwd = new THREE.Vector3()
    const right = new THREE.Vector3()
    const UP = new THREE.Vector3(0, 1, 0)
    const loop = () => {
      state.frame = requestAnimationFrame(loop)
      const dt = Math.min(clock.getDelta(), 0.1)
      const m = latest.current.mode
      const tour = state.tour
      if (tour) {
        // tur videosu: önce evin çevresinde bir tur, sonra odaları dolaşan yürüyüş
        const t = (performance.now() - tour.t0) / 1000
        if (t < tour.orbitS) {
          const ang = (t / tour.orbitS) * Math.PI * 2 + Math.PI / 4
          const R = state.extent * 1.05
          persp.position.set(Math.cos(ang) * R, state.extent * 0.55, Math.sin(ang) * R)
          persp.lookAt(0, 1, 0)
        } else {
          if (!tour.walking) {
            tour.walking = true
            tour.onWalk()
          }
          let d = (t - tour.orbitS) * tour.speed
          const si = tour.segs.findIndex((sg) => (d -= sg.total) < 0)
          if (si < 0) {
            state.tour = null
            tour.onEnd()
          } else {
            const sg = tour.segs[si]
            d += sg.total
            if (tour.seg !== si) [tour.seg, tour.look] = [si, null] // yeni parça: kesme, bakış sıfırlanır
            const [x, z] = pointAt(sg.pts, sg.cum, d)
            const [lx, lz] = pointAt(sg.pts, sg.cum, Math.min(sg.total, d + 1.5))
            persp.position.set(x, EYE, z)
            // bakış yumuşak döner: hedefe az az yaklaşır
            tour.look = tour.look ? [tour.look[0] + (lx - tour.look[0]) * 0.06, tour.look[1] + (lz - tour.look[1]) * 0.06] : [lx, lz]
            persp.lookAt(tour.look[0], EYE - 0.15, tour.look[1])
          }
        }
        draw(persp)
        return
      }
      if (m === 'walk') {
        const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)
        const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0)
        if (f || r) {
          // bakılan yönün yere izdüşümü: yukarı bakarken de yerde yürünür
          persp.getWorldDirection(fwd)
          fwd.y = 0
          fwd.normalize()
          right.crossVectors(fwd, UP)
          const step = new THREE.Vector3().addScaledVector(fwd, f * WALK_SPEED * dt).addScaledVector(right, r * WALK_SPEED * dt)
          // eksen eksen dene: duvara çarpınca duvar boyunca kayarak ilerlensin
          const level = state.stair ? Math.round(state.footY / state.floorH) : 0
          const lines = state.stair ? (state.collidersByFloor[level] ?? state.colliders) : state.colliders
          const onStair = (x, z) => state.stair && stairHeight(state.stair, x, z, state.footY, state.floorH, state.collidersByFloor.length - 1) !== null
          for (const ax of ['x', 'z']) {
            const nx = persp.position.x + (ax === 'x' ? step.x : 0)
            const nz = persp.position.z + (ax === 'z' ? step.z : 0)
            // merdivende yürürken kat çarpışması yok (kolun kendi kenarları korkuluk); merdivenden çıkınca yeniden
            if (onStair(nx, nz) && onStair(persp.position.x, persp.position.z)) persp.position[ax] = ax === 'x' ? nx : nz
            else if (!blocked(lines, nx, nz)) persp.position[ax] = ax === 'x' ? nx : nz
          }
        }
        if (state.stair) {
          const h = stairHeight(state.stair, persp.position.x, persp.position.z, state.footY, state.floorH, state.collidersByFloor.length - 1)
          const target = h ?? Math.round(state.footY / state.floorH) * state.floorH
          state.footY += (target - state.footY) * Math.min(1, dt * 14) // basamakta yumuşak yükselme
          const lvl = Math.round(state.footY / state.floorH)
          if (lvl !== state.shownLevel) {
            state.shownLevel = lvl
            latest.current.onLevel?.(lvl)
          }
        } else state.footY = 0
        persp.position.y = state.footY + EYE
      } else if (m === 'orbit') orbit.update()
      else if (m === 'top') topControls.update()
      const cam = m === 'top' ? ortho : persp
      draw(cam)
      // mini harita: kamera konumu ve bakış yönü (React'e uğramadan doğrudan SVG)
      const dot = mini.current
      if (dot && state.mapper) {
        persp.getWorldDirection(fwd)
        const px = persp.position.x * state.mapper.ppm + state.w / 2
        const py = persp.position.z * state.mapper.ppm + state.h / 2
        dot.setAttribute('transform', `translate(${px} ${py}) rotate(${(Math.atan2(fwd.z, fwd.x) * 180) / Math.PI})`)
      }
    }
    loop()
    return () => {
      cancelAnimationFrame(state.frame)
      ro.disconnect()
      window.removeEventListener('keydown', kd)
      window.removeEventListener('keyup', ku)
      orbit.dispose()
      topControls.dispose()
      renderer.domElement.removeEventListener('pointerdown', lookDown)
      window.removeEventListener('pointermove', lookMove)
      window.removeEventListener('pointerup', lookUp)
      ;[houseG, furnG, lightG, floorsG].forEach(disposeGroup)
      gtao.dispose()
      composer.dispose()
      renderer.dispose()
      el.removeChild(renderer.domElement)
    }
  }, [])

  // Ev geometrisi: analiz ya da duvarlar değişince yeniden kurulur
  useEffect(() => {
    const s = three.current
    if (!s || !analysis?.scale_px_per_cm) return
    disposeGroup(s.houseG)
    const wallHex = WALL_COLORS[wallColor]?.[0]
    const houseOpts = { wallH, style: materialStyle, wallColor: wallHex, materials, frameHex: FRAME_COLORS[frameColor]?.[1] }
    // katın düzeni (eklenen/değiştirilen kapı, pencere, cam): Tepeden/Yürü'de seçili kat, Yörünge'de zemin + her üst kat kendi
    const tol = Math.max(10, (analysis.wall_thickness_px || 8) * 1.5)
    const layouts = [0, 1, 2].map((k) => floorLayout(segments, analysis.openings, floorEdits?.[k], tol))
    const stacked = mode !== 'top' // Yörünge ve Yürü: katlar gerçek yükseklikte üst üste; Tepeden: seçili kat tek başına
    const here = layouts[stacked ? 0 : activeFloor]
    s.layout = layouts[activeFloor]
    const multi = (extraFloors ?? 0) > 0
    // yürürken tavan: tek katlıda zemin katın tavanı, çok katlıda üst katların döşemesi (merdiven boşluklu) + en üstte tavan
    s.houseG.add(buildHouse(analysis, here.segments, { ...houseOpts, ceiling: mode === 'walk' && !multi, openings: here.openings }))
    s.houseG.add(buildUpperFloors(analysis, segments, { ...houseOpts, extra: extraFloors, lift: elevator, showUpper: stacked, layouts, capTop: mode === 'walk' }))
    const roofY = wallH + (extraFloors ?? 0) * (wallH + SLAB)
    if (mode === 'orbit') s.houseG.add(buildRoof(analysis, segments, roof, roofY, wallHex ?? STYLE_MATERIALS[materialStyle]?.wall, ROOF_COLORS[roofColor]?.[0], garden))
    s.houseG.add(buildGarden(analysis, segments, garden))
    s.houseG.add(buildSurroundings(analysis, segments, garden))
    s.mapper = makeMapper(analysis)
    s.analysis = analysis
    // yürürken çarpışma: duvarlar ve pencereler (pencereden geçilmez; kapılar boşluk olarak kalır)
    const mp = s.mapper
    const toLines = (lay) => [...lay.segments, ...lay.openings.filter((o) => o.kind !== 'door').map((o) => o.seg)].map(([x1, y1, x2, y2, t]) => [
      mp.x(x1), mp.z(y1), mp.x(x2), mp.z(y2), t / mp.ppm / 2,
    ])
    s.colliders = toLines(here)
    // çok katlı yürüyüş: merdiven, asansör ve kat kat çarpışma (merdivenin yanından/üst ucundan çıkılmaz, boşluğa düşülmez)
    s.floorH = wallH + SLAB
    s.stair = multi ? stairPlan(analysis, mp, s.floorH, layouts[0].openings) : null
    s.lift = s.stair && elevator ? liftPlan(s.stair) : null
    s.collidersByFloor = layouts.slice(0, (extraFloors ?? 0) + 1).map((lay, k) => {
      const lines = toLines(lay)
      if (!s.stair) return lines
      const st = s.stair
      const extra = holeRailLines(st, k === 0 ? 'low' : (k - 1) % 2 ? 'low' : 'high').map(([a1, b1, a2, b2]) => [a1, b1, a2, b2, 0.03])
      if (k === 0) {
        // zemin: yalnızca kolun başından çıkılır; açık uzun kenar ve yüksek uç kapalı
        const [x1, z1] = st.alongX ? [st.x + st.len, st.z + st.w] : [st.x + st.w, st.z + st.len]
        return [...lines, ...(st.alongX ? [[st.x, z1, x1, z1, 0.03], [x1, st.z, x1, z1, 0.03]] : [[x1, st.z, x1, z1, 0.03], [st.x, z1, x1, z1, 0.03]])]
      }
      return [...lines, ...extra]
    })
    s.w = analysis.width
    s.h = analysis.height
    const ext = Math.max(analysis.width, analysis.height) / s.mapper.ppm
    if (Math.abs(ext - s.extent) > 0.01) {
      s.extent = ext
      s.orbit.target.set(0, 0, 0)
      s.persp.position.set(ext * 0.35, ext * 0.75, ext * 0.75)
      s.ortho.position.set(0, 30, 0.001)
      s.ortho.lookAt(0, 0, 0)
      s.topControls.target.set(0, 0, 0)
      window.dispatchEvent(new Event('resize'))
      s.renderer.domElement.dispatchEvent(new Event('resize'))
    }
  }, [analysis, segments, wallH, materialStyle, mode, roof, roofColor, wallColor, garden, extraFloors, elevator, materials, real, floorEdits, activeFloor, frameColor])

  useEffect(() => {
    const s = three.current
    if (!s || !analysis?.scale_px_per_cm) return
    disposeGroup(s.furnG)
    // Yörünge'de üst katlar görünür: seçili katın eşyası kendi yüksekliğinde, diğer katlarınki de (tıklanmaz).
    // Tepeden/Yürü'de yalnızca zemin kat çizilir; plan aynı olduğu için seçili katın eşyası zemin yüksekliğinde gösterilir.
    const floorH = wallH + SLAB
    const own = buildFurniture(analysis, furniture, selected, materials)
    if (mode !== 'top') own.position.y = activeFloor * floorH
    s.furnG.add(own)
    if (mode !== 'top') {
      for (let k = 0; k <= (extraFloors ?? 0); k++) {
        const items = k ? floorFurniture?.[k] : groundFurniture
        if (k === activeFloor || !items?.length) continue
        const other = buildFurniture(analysis, items, null, materials)
        other.traverse((o) => delete o.userData.furniture)
        other.position.y = k * floorH
        s.furnG.add(other)
      }
    }
  }, [analysis, furniture, selected, materials, real, mode, activeFloor, groundFurniture, floorFurniture, wallH, extraFloors])

  useEffect(() => {
    const s = three.current
    if (!s || !analysis?.scale_px_per_cm) return
    disposeGroup(s.lightG)
    const { group, bg, env, sky } = buildLights(analysis, lighting, wallH, sun ?? DEFAULT_SUN, mode === 'walk')
    s.lightG.add(group)
    s.scene.background = sky ? null : new THREE.Color(bg)
    // ufuk sisi: geniş çimin kenarı gökyüzüne yumuşakça karışsın
    const ext = Math.max(analysis.width, analysis.height) / (analysis.scale_px_per_cm * 100)
    s.scene.fog = new THREE.Fog(lighting === 'gece' ? bg : lighting === 'gun_batimi' ? 0xc99a7c : 0xb4cbd8, ext * 2.5, ext * 6)
    s.scene.environmentIntensity = mode === 'walk' ? env * 0.6 : env
    s.renderer.toneMappingExposure = mode === 'walk' ? 1.3 : 1.05 // iç mekân: göz içeriye alışır (fotoğrafçı da pozlamayı açar)
    if (!isReal()) return
    let cancelled = false
    loadHdri(lighting, s.renderer).then((h) => {
      if (cancelled || !h) return
      s.lightG.traverse((o) => o.material?.uniforms?.rayleigh && (o.visible = false)) // Sky yerine fotoğraf gökyüzü
      s.scene.background = h.texture
      s.scene.backgroundIntensity = lighting === 'gece' ? 0.6 : 0.9
      s.scene.environment = h.env
      s.scene.environmentIntensity = (mode === 'walk' ? 1 : 0.8) * (lighting === 'gece' ? 0.3 : 1) // içeride de gök ışığı (pencereden giren yansıyan ışığın yerine)
      s.scene.fog = null // HDRI ufku zaten doğal; sis fotoğrafı soldurur
    })
    return () => {
      cancelled = true
    }
  }, [analysis, lighting, wallH, sun, mode, real])

  // Diğer katlar: her katın planı analiz edilip yarı saydam duvar olarak üst üste konur
  // shortcut: katların planları aynı ölçek ve hizada varsayılır (plan merkezleri çakışır); farklı hizada çizilmiş planlarda kayar
  useEffect(() => {
    const s = three.current
    if (!s) return
    disposeGroup(s.floorsG)
    if (!showFloors || !floors?.length || !projectId) return
    let cancelled = false
    const myIdx = floors.findIndex((f) => f.id === projectId)
    ;(async () => {
      for (const [i, f] of floors.entries()) {
        if (f.id === projectId) continue
        try {
          const p = await apiJson(`/api/projects/${f.id}`)
          const file = await blobToFile(fileUrl(p.plan_url), p.name)
          const a = await apiJson('/api/analyze', { form: planForm(file, p.state) })
          if (cancelled || !a.scale_px_per_cm) continue
          const h = (p.state.wall_height_cm ?? 270) / 100
          const g = buildHouse(a, p.state.segments ?? a.segments, { wallH: h, ghost: true })
          g.position.y = (i - myIdx) * (wallH + SLAB)
          s.floorsG.add(g)
        } catch {
          // bir kat açılamazsa diğerleri yine gösterilsin
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [showFloors, floors, projectId, wallH])

  // Mod değişimi: yürüyüşte göz hizasına in, ortografikte tepeden bak
  useEffect(() => {
    const s = three.current
    if (!s) return
    s.orbit.enabled = mode === 'orbit'
    s.topControls.enabled = mode === 'top'
    if (mode === 'walk') {
      const big = [...(analysis?.rooms ?? [])].sort((x, y) => y.area_px - x.area_px)[0]
      s.footY = 0
      if (big && s.mapper) s.persp.position.set(s.mapper.x(big.center[0] * analysis.width), EYE, s.mapper.z(big.center[1] * analysis.height))
      s.look.yaw = 0
      s.look.pitch = 0
      s.aim()
    } else {
      if (mode === 'orbit') s.persp.position.set(s.extent * 0.35, s.extent * 0.75, s.extent * 0.75)
    }
    // ölçü değişince ortografik çerçeve
    const el = host.current
    const w = el.clientWidth || 1
    const h = el.clientHeight || 1
    const e = s.extent * 0.6
    Object.assign(s.ortho, { left: -e * (w / h), right: e * (w / h), top: e, bottom: -e })
    s.ortho.updateProjectionMatrix()
  }, [mode, analysis])

  // Oda oda render: yürüyüş modunda (tavan var) her odanın köşesinden ortasına bakan göz hizası görüntü
  async function captureRooms() {
    const s = three.current
    const a = analysis
    const rooms = targetRooms(a, roomNames).filter((x) => ROOM_PROMPT[x.kind])
    const saved = { pos: s.persp.position.clone(), quat: s.persp.quaternion.clone(), fov: s.persp.fov }
    s.persp.fov = 70 // iç mekân fotoğrafı: geniş açı
    s.persp.updateProjectionMatrix()
    const shots = []
    for (const { r, kind, guessed } of rooms) {
      const shot = roomShot(a, r, furniture)
      s.persp.position.set(s.mapper.x(shot.at[0]), EYE, s.mapper.z(shot.at[1]))
      s.persp.lookAt(s.mapper.x(shot.look[0]), 1.0, s.mapper.z(shot.look[1]))
      s.draw(s.persp)
      const blob = await new Promise((ok) => s.renderer.domElement.toBlob(ok, 'image/png'))
      const name = roomNames[r.id]?.trim()
      if (blob) shots.push({ blob, room: { label: name || `${ROOM_LABEL[kind]}${guessed ? ' (tahmin)' : ''}`, en: ROOM_PROMPT[kind] } })
    }
    s.persp.position.copy(saved.pos)
    s.persp.quaternion.copy(saved.quat)
    s.persp.fov = saved.fov
    s.persp.updateProjectionMatrix()
    setCapturing(false)
    if (shots.length) onRenderRooms(shots)
  }

  // Tur videosu: kanvas MediaRecorder ile kaydedilir (MP4 destekleniyorsa MP4, yoksa WebM) ve indirilir
  function startTour() {
    const s = three.current
    const rooms = targetRooms(analysis, roomNames).filter((x) => x.kind !== 'bos').sort((p, q) => q.r.area_px - p.r.area_px)
    const segs = tourPath(analysis, s.colliders ?? [], rooms).map((pts) => {
      const cum = [0]
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
      return { pts, cum, total: cum[cum.length - 1] }
    }).filter((sg) => sg.total > 0.5)
    if (!segs.length || typeof MediaRecorder === 'undefined') return setTourMsg('Bu planda tur yolu bulunamadı ya da tarayıcı video kaydını desteklemiyor.')
    const total = segs.reduce((n, sg) => n + sg.total, 0)
    const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t))
    const rec = new MediaRecorder(s.renderer.domElement.captureStream(30), { mimeType: type, videoBitsPerSecond: 8_000_000 })
    const chunks = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = () => {
      const a = document.createElement('a')
      const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm'
      a.href = URL.createObjectURL(new Blob(chunks, { type }))
      a.download = `planvizyon-tur.${ext}`
      a.click()
      URL.revokeObjectURL(a.href)
      setTourMsg(`Video indirildi (${ext.toUpperCase()}).`)
    }
    setMode('orbit')
    setTourMsg('Tur videosu kaydediliyor… bitene kadar sekmeyi değiştirmeyin.')
    rec.start()
    s.tour = {
      t0: performance.now(), orbitS: TOUR_ORBIT_S, segs, seg: -1, speed: Math.max(TOUR_SPEED, total / TOUR_MAX_WALK_S),
      onWalk: () => setMode('walk'),
      onEnd: () => {
        if (rec.state !== 'inactive') rec.stop()
        setMode('orbit')
      },
    }
  }

  // görüntüleyici kapanırsa (sekme değişti) kayıt durdurulur, o ana kadarki video yine indirilir
  useEffect(() => () => {
    const s = three.current
    if (s?.tour) {
      const t = s.tour
      s.tour = null
      t.onEnd()
    }
  }, [])

  // 360° tur: her odanın ortasında (göz hizası) panorama; odalar arası geçiş için plan konumu da saklanır
  async function capturePanos() {
    const s = three.current
    const a = analysis
    const rooms = targetRooms(a, roomNames).filter((x) => x.kind !== 'bos')
    const shots = []
    for (const { r, kind, guessed } of rooms) {
      const c = [r.center[0] * a.width, r.center[1] * a.height]
      const at = inPoly(c, r.polygon) ? c : roomShot(a, r, []).at
      const image = capturePano(s.renderer, s.scene, new THREE.Vector3(s.mapper.x(at[0]), 1.5, s.mapper.z(at[1])))
      const name = roomNames[r.id]?.trim()
      shots.push({ image, pos: at.map(Math.round), room: name || `${ROOM_LABEL[kind]}${guessed ? ' (tahmin)' : ''}` })
      await new Promise((ok) => setTimeout(ok, 0)) // arayüz donmasın
    }
    setCapturing(false)
    if (shots.length) onPanos(shots, a.scale_px_per_cm * 100)
  }

  // yürüyüşe geçilince ev tavanla yeniden kurulur (yukarıdaki etki), sonra çekim yapılır
  useEffect(() => {
    if (mode === 'walk' && pendingRooms.current) {
      const job = pendingRooms.current
      pendingRooms.current = false
      if (job === 'pano') capturePanos()
      else captureRooms()
    }
  })

  // Eşya yerleştir: tepeden/yörüngede tıkla-yerleştir ve sürükle; yürürken ortadaki artıyla yerleştir, eline al, bırak.
  // R döndür, Delete sil.
  useEffect(() => {
    const s = three.current
    if (!s || !furnish) return
    const dom = s.renderer.domElement
    const ray = new THREE.Raycaster()
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const hit = new THREE.Vector3()
    let dragging = null
    const toNdc = (e) => {
      const r = dom.getBoundingClientRect()
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    }
    const cam = () => (latest.current.mode === 'top' ? s.ortho : s.persp)
    const toPlan = (v) => [v.x * s.mapper.ppm + s.w / 2, v.z * s.mapper.ppm + s.h / 2]
    let press = null
    const down = (e) => {
      if (!s.mapper) return
      const walking = latest.current.mode === 'walk'
      ray.setFromCamera(toNdc(e), cam())
      const f = ray.intersectObjects(s.furnG.children, true).find((i) => i.object.userData.furniture !== undefined && (!walking || i.distance <= REACH))
      if (f) {
        // eşyaya basınca seç ve sürükleyerek taşı (görünüm dönmez)
        const idx = f.object.userData.furniture
        setSelected(idx)
        dragging = idx
        s.furnDrag = true
        s.orbit.enabled = s.topControls.enabled = false
        return
      }
      press = [e.clientX, e.clientY]
    }
    const move = (e) => {
      if (dragging === null) return
      ray.setFromCamera(toNdc(e), cam())
      if (!(plane.constant = -latest.current.floorY, ray.ray.intersectPlane(plane, hit))) return
      const [x, y] = toPlan(hit)
      const { furniture: items, setFurniture: set } = latest.current
      set(items.map((it, i) => (i === dragging ? { ...it, x: Math.round(x), y: Math.round(y) } : it)))
    }
    const up = (e) => {
      if (dragging !== null) {
        dragging = null
        s.furnDrag = false
        s.orbit.enabled = latest.current.mode === 'orbit'
        s.topControls.enabled = latest.current.mode === 'top'
        return
      }
      if (!press) return
      const moved = Math.hypot(e.clientX - press[0], e.clientY - press[1])
      press = null
      if (moved > CLICK_PX) return // görünümü döndürmek/kaydırmak için sürüklendi
      ray.setFromCamera(toNdc(e), cam())
      // açıklık araçları: önce duvar/açıklık yüzeyine bak (Yörünge ve Yürü'de tıklanan yer duvarın kendisi, zemin değil)
      if (OPEN_TOOLS[latest.current.placeType]) {
        const wallHit = ray.intersectObjects(s.houseG.children, true).find((h) => h.object.userData.wall || h.object.userData.opening)
        if (wallHit) hit.copy(wallHit.point)
        else if (!(plane.constant = -latest.current.floorY, ray.ray.intersectPlane(plane, hit))) return
      } else if (!(plane.constant = -latest.current.floorY, ray.ray.intersectPlane(plane, hit))) return setSelected(null)
      if (latest.current.mode === 'walk' && hit.distanceTo(s.persp.position) > REACH) return
      const { placeType: type, furniture: items, setFurniture: set, onOpening } = latest.current
      if (!type) return setSelected(null)
      const [x, y] = toPlan(hit)
      if (OPEN_TOOLS[type]) {
        // açıklık aracı: ekle (duvara tıklanan yere) ya da değiştir (en yakın açıklığın türünü sıradakine çevir)
        if (OPEN_TOOLS[type][2]) return onOpening?.({ add: true, x, y, kind: OPEN_TOOLS[type][1], w: OPEN_TOOLS[type][2] })
        const near = (s.layout?.openings ?? []).map((o) => ({ o, d: Math.hypot((o.seg[0] + o.seg[2]) / 2 - x, (o.seg[1] + o.seg[3]) / 2 - y) }))
          .sort((p, q) => p.d - q.d)[0]
        if (!near || near.d > s.mapper.ppm) return // 1 m'den uzaksa açıklığa tıklanmadı
        const { o } = near
        const kind = OPEN_TOOLS[type][1] ?? OPEN_KINDS[(OPEN_KINDS.indexOf(o.kind) + 1) % OPEN_KINDS.length] // kapat ya da sıradaki tür
        return onOpening?.({ x: (o.seg[0] + o.seg[2]) / 2, y: (o.seg[1] + o.seg[3]) / 2, kind })
      }
      set([...items, { type, x: Math.round(x), y: Math.round(y), rot: 0 }])
      setSelected(items.length)
    }
    const key = (e) => {
      const { selected: sel, furniture: items, setFurniture: set } = latest.current
      if (sel === null || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return
      if (e.key === 'r' || e.key === 'R') set(items.map((it, i) => (i === sel ? { ...it, rot: ((it.rot ?? 0) + 90) % 360 } : it)))
      const grow = { '+': SIZE_STEP, '=': SIZE_STEP, '-': 1 / SIZE_STEP, _: 1 / SIZE_STEP }[e.key]
      if (grow) set(items.map((it, i) => (i === sel ? { ...it, s: clampSize((it.s ?? 1) * grow) } : it)))
      const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (mv && latest.current.mode !== 'walk' && s.mapper) {
        e.preventDefault()
        const px = (NUDGE_CM * (e.shiftKey ? 5 : 1) * s.mapper.ppm) / 100
        set(items.map((it, i) => (i === sel ? { ...it, x: Math.round(it.x + mv[0] * px), y: Math.round(it.y + mv[1] * px) } : it)))
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        set(items.filter((_, i) => i !== sel))
        setSelected(null)
      }
    }
    dom.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', key)
    return () => {
      dom.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', key)
    }
  }, [furnish])

  function renderView() {
    const s = three.current
    s.renderer.domElement.toBlob((b) => b && onRenderView(b), 'image/png')
  }

  if (!analysis?.scale_px_per_cm) {
    return <div className="stage-empty"><p>3D model için önce Ölçü sekmesinde duvarların bulunması gerekiyor.</p></div>
  }

  const sel = selected !== null ? furniture[selected] : null
  // k: çarpan; 0 = katalogdaki gerçek ölçüye dön
  const resize = (k) => setFurniture(furniture.map((it, i) => (i === selected ? { ...it, s: k ? clampSize((it.s ?? 1) * k) : 1 } : it)))
  return (
    <div className="viewer">
      <div className="viewer-bar">
        <div className="segmented" role="group" aria-label="Görünüm">
          {[['orbit', 'Yörünge'], ['top', 'Tepeden'], ['walk', 'Yürü']].map(([id, text]) => (
            <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{text}</button>
          ))}
        </div>
        {setLighting && (
          <div className="segmented" role="group" aria-label="Işık">
            {lightingOptions.map((l) => (
              <button key={l.id} aria-pressed={lighting === l.id} onClick={() => setLighting(l.id)}>{l.label}</button>
            ))}
          </div>
        )}
        {setWallHeight && (
          <label className="inline">
            Duvar
            <input
              className="field field-sm"
              type="number"
              min="220"
              max="450"
              step="10"
              value={wallHeight}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (v >= 220 && v <= 450) setWallHeight(v)
              }}
              aria-label="Duvar yüksekliği (cm)"
            />
            cm
          </label>
        )}
        {setSun && lighting === 'gunduz' && (
          <span className="inline sun-tools" title="Güneş, seçilen şehir, ay ve saatteki gerçek yönünden gelir. Kuzey: plandaki kuzey okunun yönü (planın yukarısından saat yönünde)">
            Güneş
            <select className="field field-sm" value={(sun ?? DEFAULT_SUN).city} onChange={(e) => setSun({ ...(sun ?? DEFAULT_SUN), city: e.target.value })} aria-label="Şehir">
              {Object.entries(CITIES).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <select className="field field-sm" value={(sun ?? DEFAULT_SUN).month} onChange={(e) => setSun({ ...(sun ?? DEFAULT_SUN), month: Number(e.target.value) })} aria-label="Ay">
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <input type="range" min="6" max="20" step="0.5" value={(sun ?? DEFAULT_SUN).hour} onChange={(e) => setSun({ ...(sun ?? DEFAULT_SUN), hour: Number(e.target.value) })} aria-label="Saat" />
            <span>{String(Math.floor((sun ?? DEFAULT_SUN).hour)).padStart(2, '0')}:{(sun ?? DEFAULT_SUN).hour % 1 ? '30' : '00'}</span>
            Kuzey
            <input className="field field-sm" type="number" min="0" max="359" step="15" value={(sun ?? DEFAULT_SUN).north} onChange={(e) => setSun({ ...(sun ?? DEFAULT_SUN), north: ((Number(e.target.value) % 360) + 360) % 360 })} aria-label="Kuzey yönü (derece)" />°
          </span>
        )}
        {floors?.length > 1 && (
          <label className="inline toggle-inline">
            <input type="checkbox" checked={showFloors} onChange={(e) => setShowFloors(e.target.checked)} />
            Diğer katlar
          </label>
        )}
        {onRenderView && !readOnly && <button className="cta cta-sm" onClick={renderView}>Bu açıdan render al</button>}
        {!readOnly && (
          <button className="ghost" onClick={startTour} disabled={touring} title="Önce evin çevresinde döner, sonra odaları kapılardan geçerek dolaşır; video indirilir">
            Tur videosu
          </button>
        )}
        {onPanos && !readOnly && (
          <button
            className="ghost"
            disabled={capturing}
            title="Her odanın ortasından 360° panorama çeker; odalar arasında tıklayarak gezilir"
            onClick={() => {
              setCapturing(true)
              pendingRooms.current = 'pano'
              setMode('walk')
            }}
          >
            360° tur oluştur
          </button>
        )}
        {onRenderRooms && !readOnly && (
          <button
            className="ghost"
            disabled={capturing}
            title="Her odanın köşesinden göz hizası görüntü alıp sırayla render eder"
            onClick={() => {
              setCapturing(true)
              pendingRooms.current = true
              setMode('walk')
            }}
          >
            Oda oda render al
          </button>
        )}
      </div>
      <div className="viewer-stage">
        <div ref={host} className={`viewer-canvas${mode === 'walk' ? ' is-walk' : ''}`} />
        {tourMsg && <div className="viewer-hint viewer-hint-top" role="status">{tourMsg}</div>}
        {mode === 'walk' && !touring && (
          <div className="viewer-hint">
            W A S D / oklar: yürü · sürükle: etrafa bak{extraFloors > 0 ? ' · merdivenden çık' : ''}{elevator && extraFloors > 0 ? ' · asansörde E/Q: kat' : ''}{furnish ? ' · tıkla: eşya koy · eşyayı sürükle: taşı' : ''}
          </div>
        )}
        {furnish && sel && (
          <div className="viewer-hint viewer-hint-top">
            {catalogItem(sel.type)?.label} seçili · sürükleyerek ya da oklarla taşıyın (Shift: 50 cm) · R: 90° döndür · + / −: büyüt / küçült · Delete: sil
            <span className="size-tools">
              <button onClick={() => resize(1 / SIZE_STEP)} aria-label="Küçült">−</button>
              <span>%{Math.round((sel.s ?? 1) * 100)} · {Math.round(catalogItem(sel.type).w * (sel.s ?? 1))}×{Math.round(catalogItem(sel.type).d * (sel.s ?? 1))} cm</span>
              <button onClick={() => resize(SIZE_STEP)} aria-label="Büyüt">+</button>
              {(sel.s ?? 1) !== 1 && <button onClick={() => resize(0)}>Gerçek ölçü</button>}
            </span>
          </div>
        )}
        <svg className="minimap" viewBox={`0 0 ${analysis.width} ${analysis.height}`} aria-hidden="true">
          {segments.map((s, i) => <line key={i} x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} strokeWidth={Math.max(s[4], 6)} />)}
          {(mode !== 'top') && <g ref={mini}><circle r={analysis.width / 45} /><path d={`M0 0 L${analysis.width / 14} ${-analysis.width / 35} L${analysis.width / 14} ${analysis.width / 35} Z`} /></g>}
        </svg>
      </div>
    </div>
  )
}
