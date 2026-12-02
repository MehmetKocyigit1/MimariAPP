// Gerçek varlıklar (Poly Haven, CC0): HDRI gökyüzü, PBR dokular, glTF eşya/bitki/ağaç modelleri.
// Dosyalar public/assets altında (scripts/fetch_assets.py indirir). Yoksa (indirilmediyse) her şey eski
// kodla çizilen görünüme düşer: yükleyiciler hata verince null döner, sahne çalışmaya devam eder.
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

const BASE = `${import.meta.env.BASE_URL}assets/`

// Varlıklar indirildi mi? (bir kez sorulur; Viewer3D sonuca göre sahneyi yeniden kurar)
let real = false
export const assetsReady = fetch(`${BASE}tex/siva/diff.jpg`, { method: 'HEAD' })
  .then((r) => (real = r.ok && (r.headers.get('content-type') ?? '').startsWith('image')))
  .catch(() => false)
export const isReal = () => real

// PBR doku setleri: ad → gerçek boyu (m; repeat = 1/size)
export const PBR = {
  laminat: 2, balik_sirti: 1.5, mermer: 2.5, seramik: 2.4, siva: 2.5, kiremit: 2, gri_kiremit: 2, cim: 3, tas_yol: 2, ahsap: 1.5,
}

// katalog türü → model, ve modelin "önü" hangi yönde (derece; katalogda ön +z)
export const MODEL_OF = {
  koltuk: ['sofa_02', 0], 'kose-koltuk': ['sofa_03', 0], tekli: ['modern_arm_chair_01', 0], sehpa: ['modern_coffee_table_01', 0],
  masa: ['dining_table', 0], sandalye: ['dining_chair_02', 0], komodin: ['side_table_01', 0], puf: ['Ottoman_01', 0],
  bitki: ['potted_plant_02', 0], konsol: ['modern_wooden_cabinet', 0], sifonyer: ['modern_wooden_cabinet', 0],
}
// bahçe ağacı türü → model
// shortcut: hafif CC0 ağaç modeli yok (Poly Haven ağaçları 64 MB–1 GB); ağaçlar kodla çizilen modelde kalır,
// küçük "ağaç" yerine gerçek çalı modeli kullanılır
export const TREE_MODEL = { meyve: 'shrub_01', zeytin: 'shrub_02' }

const texLoader = new THREE.TextureLoader()
const texCache = {}
function tex(name, file, srgb) {
  const key = `${name}/${file}`
  if (!texCache[key]) {
    const t = texLoader.load(`${BASE}tex/${name}/${file}.jpg`, undefined, undefined, () => (t.userData.failed = true))
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    t.repeat.set(1 / PBR[name], 1 / PBR[name])
    t.userData.shared = true
    texCache[key] = t
  }
  return texCache[key]
}

// PBR malzeme: renk + normal + AO/pürüzlülük/metal (arm). tint: rengi çarpan (ör. duvar boyası)
// repeat: dokunun UV birimine göre tekrar (verilirse paylaşılmayan kopya doku kullanılır)
export function pbrMaterial(name, { tint = 0xffffff, roughness = 1, normalScale = 1, repeat = null, side = THREE.FrontSide } = {}) {
  const own = (t) => {
    if (!repeat) return t
    const c = t.clone()
    c.userData = {}
    c.repeat.set(repeat, repeat)
    c.needsUpdate = true
    return c
  }
  const arm = own(tex(name, 'arm', false))
  return new THREE.MeshStandardMaterial({
    side,
    map: own(tex(name, 'diff', true)), normalMap: own(tex(name, 'nor', false)), normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: arm, metalnessMap: arm, aoMap: arm, roughness, metalness: 1, color: tint,
  })
}

// HDRI: ad → { texture (equirect), env (PMREM) } sözü; bir kez yüklenir
const hdrCache = {}
export function loadHdri(name, renderer) {
  if (!hdrCache[name]) {
    hdrCache[name] = new HDRLoader().loadAsync(`${BASE}hdri/${name}.hdr`).then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping
      const pm = new THREE.PMREMGenerator(renderer)
      const env = pm.fromEquirectangular(t).texture
      pm.dispose()
      return { texture: t, env }
    }).catch(() => null)
  }
  return hdrCache[name]
}

// glTF modeli: kopya döner (paylaşılan geometri/malzeme); yoksa null
const gltfLoader = new GLTFLoader()
const modelCache = {}
export function loadModel(id) {
  modelCache[id] ??= gltfLoader.loadAsync(`${BASE}models/${id}/${id}.gltf`).then((g) => {
    g.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = true
        o.userData.shared = true // dispose edilmesin: önbellekteki asıl modelin parçası
      }
    })
    return g.scene
  }).catch(() => null)
  return modelCache[id].then((s) => (s ? s.clone(true) : null))
}

// Modeli verilen ölçüye oturtur: en/derinlik (m) ayak izine sığacak tek ölçekle, tabanı y=0, ortası orijinde
export function fitModel(obj, w, d, h, rotDeg = 0) {
  const holder = new THREE.Group()
  obj.rotation.y = (rotDeg * Math.PI) / 180
  holder.add(obj)
  const box = new THREE.Box3().setFromObject(holder)
  const size = box.getSize(new THREE.Vector3())
  const k = Math.min(w / size.x, d / size.z, h ? (h * 1.15) / size.y : Infinity)
  obj.scale.setScalar(k)
  const b2 = new THREE.Box3().setFromObject(holder)
  const c = b2.getCenter(new THREE.Vector3())
  obj.position.set(-c.x, -b2.min.y, -c.z)
  return holder
}
