// "Yapay zekâya söyle" kutusu: Türkçe komutu sahne değişikliklerine çevirir.
// shortcut: anahtar kelime ayrıştırıcı (çevrimdışı, ücretsiz; kullanıcı kararı); yeni söyleyişler tablolara eklenir.
import { CATALOG } from './furniture.js'
import { materialPrompt } from './materials.js'

const fold = (s) => s.toLocaleLowerCase('tr').replace(/[çğıöşüâî]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i' })[c])

const STYLE_WORDS = [
  ['modern', 'modern'], ['minimal', 'modern'], ['sade ', 'modern'], ['cagdas', 'modern'],
  ['klasik', 'klasik'], ['geleneksel', 'klasik'], ['osmanli', 'klasik'], ['eski tarz', 'klasik'],
  ['skandinav', 'skandinav'], ['nordik', 'skandinav'], ['dogal', 'skandinav'],
  ['luks', 'luks'], ['lux', 'luks'], ['gosterisli', 'luks'], ['pahali', 'luks'],
]
const LIGHT_WORDS = [
  ['gun batimi', 'gun_batimi'], ['gunes bat', 'gun_batimi'], ['gun dogumu', 'gun_batimi'], ['aksam', 'gun_batimi'],
  ['gunduz', 'gunduz'], ['sabah', 'gunduz'], ['oglen', 'gunduz'], ['gun isigi', 'gunduz'], ['aydinlik', 'gunduz'],
  ['gece', 'gece'], ['karanlik', 'gece'],
]
// sıra önemli: "tek kişilik yatak" "yatak"tan önce; sözler RegExp'e girer ('\bada\b': "odada" ada sayılmasın)
const ITEM_WORDS = [
  ['kose koltu', 'kose-koltuk'], ['l koltu', 'kose-koltuk'], ['calisma masa', 'calisma-masasi'], ['bilgisayar masa', 'calisma-masasi'],
  ['ders masa', 'calisma-masasi'], ['ofis sandalye', 'ofis-sandalyesi'], ['calisma sandalye', 'ofis-sandalyesi'], ['bebek yata', 'bebek-yatagi'],
  ['mutfak ada', 'ada'], ['adasi', 'ada'], ['\\bada\\b', 'ada'], ['ranza', 'ranza'], ['camasir', 'camasir'], ['bulasik', 'bulasik'], ['firin', 'firin'], ['ocak', 'firin'],
  ['puf', 'puf'], ['lambader', 'lambader'], ['abajur', 'lambader'], ['kitapli', 'kitaplik'], ['kitap raf', 'kitaplik'], ['konsol', 'konsol'],
  ['piyano', 'piyano'], ['sifonyer', 'sifonyer'], ['ayna', 'ayna'], ['portmanto', 'portmanto'], ['vestiyer', 'portmanto'], ['ayakkabili', 'portmanto'],
  ['tek kisilik', 'tek-yatak'], ['cift kisilik', 'cift-yatak'], ['yata', 'cift-yatak'], ['tekli', 'tekli'], ['berjer', 'tekli'],
  ['koltu', 'koltuk'], ['kanepe', 'koltuk'], ['sehpa', 'sehpa'], ['televizyon', 'tv'], ['tv', 'tv'], ['somine', 'somine'],
  ['sandalye', 'sandalye'], ['masa', 'masa'], ['komodin', 'komodin'], ['buzdolab', 'buzdolabi'], ['gardirop', 'dolap'],
  ['dola', 'dolap'], ['tezgah', 'tezgah'], ['kuvet', 'kuvet'], ['dus', 'dus'], ['lavabo', 'lavabo'],
  ['klozet', 'klozet'], ['hali', 'hali'], ['bitki', 'bitki'], ['saksi', 'bitki'], ['cicek', 'bitki'], ['lamba', 'lambader'],
]
// oda adındaki kök → oda türü (kullanıcının Ölçü sekmesinde verdiği adlar)
const ROOM_KINDS = [['salon', 'salon'], ['oturma', 'salon'], ['misafir', 'salon'], ['ebeveyn', 'yatak'], ['mutfa', 'mutfak'], ['banyo', 'banyo'], ['wc', 'banyo'], ['tuvalet', 'banyo'], ['yemek', 'yemek'], ['cocuk', 'cocuk'], ['yatak', 'yatak'], ['calisma', 'calisma'],
  // döşenmeyen alanlar (plan yazısından da gelir: labels.py)
  ['antre', 'bos'], ['hol', 'bos'], ['koridor', 'bos'], ['kiler', 'bos'], ['balkon', 'bos'], ['teras', 'bos']]
const ROOM_RE = /\b(salon\w*|oturma odas\w*|misafir odas\w*|ebeveyn\w*(?: odas\w*)?|mutfa\w*|banyo\w*|wc\w*|tuvalet\w*|yemek odas\w*|cocuk odas\w*|yatak odas\w*|calisma odas\w*)/
// oda oda render'da prompt'a giden İngilizce oda adı
export const ROOM_PROMPT = { salon: 'living room', mutfak: 'kitchen', banyo: 'bathroom', yemek: 'dining room', cocuk: "child's bedroom", yatak: 'bedroom', calisma: 'home office' }
export const ROOM_LABEL = { salon: 'salon', mutfak: 'mutfak', banyo: 'banyo', yemek: 'yemek odası', cocuk: 'çocuk odası', yatak: 'yatak odası', calisma: 'çalışma odası', bos: 'antre/balkon' }

// oda merkezine göre [tür, dx cm, dy cm, dönüş°]; eşyanın önü +y (planda aşağı)
const KITS = {
  salon: [['hali', 0, 10, 0], ['koltuk', 0, 110, 180], ['sehpa', 0, 10, 0], ['tv', 0, -120, 0], ['bitki', 150, 110, 0], ['lambader', -150, 110, 0]],
  yatak: [['cift-yatak', 0, 0, 0], ['komodin', -105, -75, 0], ['komodin', 105, -75, 0]],
  cocuk: [['tek-yatak', -40, 0, 0], ['komodin', 30, -75, 0]],
  mutfak: [['tezgah', 0, -60, 0], ['buzdolabi', 160, -65, 0], ['firin', -150, -65, 0]],
  banyo: [['lavabo', -55, -55, 0], ['klozet', 15, -50, 0], ['dus', 40, 40, 0]],
  calisma: [['calisma-masasi', 0, -60, 0], ['ofis-sandalyesi', 0, -10, 180], ['kitaplik', 90, 60, 180]],
  bos: [], // antre, balkon, kiler: döşenmez
  yemek: [['masa', 0, 0, 0], ['sandalye', -40, -65, 0], ['sandalye', 40, -65, 0], ['sandalye', -40, 65, 180], ['sandalye', 40, 65, 180]],
}

// duvar renkleri: anahtar → [3D rengi, render prompt'u]; "açık gri" "gri"den önce
export const WALL_COLORS = {
  'acik gri': [0xcfcfcb, 'light grey'], 'acik mavi': [0xa9c8e0, 'light blue'], 'acik yesil': [0xc4dcb8, 'light green'],
  beyaz: [0xf4f2ee, 'white'], krem: [0xf1e6cf, 'cream'], bej: [0xd9c7a7, 'beige'], gri: [0x9a9a98, 'grey'],
  antrasit: [0x45474b, 'anthracite'], siyah: [0x2a2a2a, 'black'], sari: [0xe8cf6a, 'yellow'], turuncu: [0xe39a4f, 'orange'],
  kirmizi: [0xb5483b, 'red'], bordo: [0x7a2a2e, 'burgundy'], pembe: [0xe8b4b8, 'pink'], somon: [0xf0a58b, 'salmon'],
  terakota: [0xc0694a, 'terracotta'], lacivert: [0x2c3e66, 'navy blue'], mavi: [0x4f7fb5, 'blue'], mint: [0xb7e0cf, 'mint green'],
  yesil: [0x7fa77a, 'green'], haki: [0x8a8a5c, 'khaki'], lila: [0xc3b1d9, 'lilac'], mor: [0x7d5a9e, 'purple'], kahve: [0x6e4b35, 'brown'],
}
// ağaç türleri: anahtar kelime → tür; 3D biçimi ve prompt adı Viewer3D/promptExtras'ta
const TREE_WORDS = [['cam', 'cam'], ['selvi', 'selvi'], ['servi', 'selvi'], ['palmiye', 'palmiye'], ['zeytin', 'zeytin'], ['meyve', 'meyve'], ['elma', 'meyve'], ['limon', 'meyve'], ['portakal', 'meyve'], ['cinar', 'agac'], ['ihlamur', 'agac'], ['mese', 'agac'], ['agac', 'agac']]
export const TREE_NAMES = { cam: ['çam', 'pine'], selvi: ['selvi', 'cypress'], palmiye: ['palmiye', 'palm'], zeytin: ['zeytin', 'olive'], meyve: ['meyve', 'fruit'], agac: ['ağaç', 'deciduous'] }
const NUMBER_WORDS = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10 }
const MAX_TREES = 30
const DEFAULT_TREES = 4

// çatı renkleri: anahtar → [3D rengi, prompt]; anahtar kelimeler ROOF_COLOR_WORDS'te
export const ROOF_COLORS = {
  kiremit: [0xa5472e, 'red clay tile'], antrasit: [0x3c3f44, 'anthracite'], gri: [0x7b7d80, 'grey'], siyah: [0x26272a, 'black'],
  kahve: [0x5b3a2a, 'brown'], yesil: [0x3f5f45, 'green'], mavi: [0x3d5a7a, 'blue'],
}
const ROOF_COLOR_WORDS = [
  ['kiremit', 'kiremit'], ['kirmizi', 'kiremit'], ['turuncu', 'kiremit'], ['antrasit', 'antrasit'], ['koyu gri', 'antrasit'], ['fume', 'antrasit'],
  ['gri', 'gri'], ['siyah', 'siyah'], ['kahve', 'kahve'], ['yesil', 'yesil'], ['mavi', 'mavi'], ['lacivert', 'mavi'],
]
const ROOF_TYPES = [
  ['tek egim', 'tek'], ['tek yon', 'tek'], ['tek taraf', 'tek'], ['modern cati', 'tek'], ['egik modern', 'tek'], ['shed', 'tek'],
  ['besik', 'besik'], ['ucgen', 'besik'], ['iki egim', 'besik'], ['iki yon', 'besik'], ['semer', 'besik'],
  ['kirma', 'kirma'], ['dort egim', 'kirma'], ['dort yon', 'kirma'], ['piramit', 'kirma'], ['kiremitli', 'kirma'],
  ['duz', 'duz'], ['teras', 'duz'], ['beton', 'duz'],
]
export const ROOF_LABEL = { kirma: 'kırma', besik: 'beşik', tek: 'tek eğimli (modern)', duz: 'düz teras' }

// bahçe öğeleri: anahtar, eşleşme, ad, prompt
const GARDEN_FEATURES = [
  ['pool', /havuz\w*/, 'havuz', 'swimming pool'],
  ['wall', /bahce(?:yi|nin|ye)? (?:etrafina |cevresine )?duvar\w*|bahce duvar\w*|duvarla cevir\w*|\b(?:tas|beton|kagir) duvar\w*|istinat\w*/, 'bahçe duvarı', 'stone garden wall'],
  ['hedge', /\bcit\w*|\bcali\w*|\bpitto\w*|yesil duvar\w*|bitki duvar\w*/, 'çit (çalı)', 'neatly trimmed green hedge'],
  ['path', /\byol\w*|patika\w*|kaldirim\w*|tas dose\w*|yuruyus\w*/, 'taş yol', 'stone garden path'],
  ['flowers', /cicek\w*|\bgul\w*|\blale\w*|papatya\w*|lavanta\w*|menekse\w*|sardunya\w*|begonvil\w*|ortanca\w*/, 'çiçek tarhı', 'colorful flower beds'],
  ['pergola', /kamelya\w*|pergola\w*|cardak\w*|gazebo\w*|golgelik\w*/, 'kamelya', 'modern wooden pergola'],
  ['seating', /oturma (?:grub|alan)\w*|bahce (?:masa|takim|mobilya|koltu|sandalye)\w*|piknik\w*|dis mekan mobilya\w*/, 'oturma grubu', 'outdoor dining set'],
  ['loungers', /sezlong\w*|guneslen\w*|sezlon\w*/, 'şezlong', 'sun loungers'],
  ['bbq', /barbek\w*|mangal\w*|\bizgara\w*/, 'barbekü', 'brick barbecue'],
  ['lights', /aydinlatma\w*|\blamba\w*|fener\w*|bahce isik\w*|spot\w*/, 'bahçe aydınlatması', 'warm garden lights'],
  ['solar', /gunes (?:panel|enerji)\w*|solar\w*|fotovoltaik\w*/, 'güneş paneli', 'solar panels on the roof'],
  ['chimney', /\bbaca\w*/, 'baca', 'chimney'],
]
export const GARDEN_LABEL = Object.fromEntries(GARDEN_FEATURES.map(([k, , label]) => [k, label]))
const GARDEN_PROMPT = Object.fromEntries(GARDEN_FEATURES.map(([k, , , p]) => [k, p]))
// henüz yapılamayanlar: dürüstçe söylenir
const UNSUPPORTED = [
  [/garaj\w*|otopark\w*|\baraba\w*/, 'garaj/otopark'], [/balkon\w*|teras kat/, 'balkon'], [/jakuzi\w*|sauna\w*|hamam\w*/, 'jakuzi/sauna'],
  [/bodrum\w*/, 'bodrum kat'], [/\bpencere\w*|\bkapi\w*/, 'kapı/pencere (Ölçü sekmesindeki Kapı/pencere aracını kullanın)'],
]
const MAX_FLOORS = 2 // zemin + 2 üst kat (tripleks)
const SIZE_MIN = 0.5 // eşya ölçeği sınırları (Viewer3D ile aynı)
const SIZE_MAX = 2
const clampSize = (v) => Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, v)) * 100) / 100

export const roomKind = (name) => ROOM_KINDS.find(([w]) => fold(name ?? '').includes(w))?.[1]
const has = (t, ...words) => words.some((w) => t.includes(w))

// Metindeki eşyalar ve sayıları: "mutfağa ada ve 2 fırın"; bulunan söz çıkarılır ("köşe koltuk" ayrıca "koltuk" sayılmasın)
function findItems(text) {
  const found = []
  let rest = text
  for (const [w, type] of ITEM_WORDS) {
    const m = rest.match(new RegExp(`(?:\\b([1-8]|${Object.keys(NUMBER_WORDS).slice(0, 8).join('|')})\\s+(?:tane |adet )?)?${w}\\w*`))
    if (!m) continue
    found.push({ type, count: m[1] ? Number(NUMBER_WORDS[m[1]] ?? m[1]) : 1 })
    rest = rest.replace(m[0], ' ')
  }
  return found
}

// Metin → eylem listesi (saf işlev, test edilir)
export function parseCommand(text) {
  let t = `${fold(text)} ` // sondaki boşluk: 'sade ' gibi tam kelime eşleşmeleri
  const out = []
  const renderWord = has(t, 'render', 'gorsel', 'resim', 'fotograf', 'foto ')
  // "görsel çıkar" render demek, silme değil
  const removing = has(t, 'kaldir', 'sil', 'kapat', 'temizle', 'bosalt', 'olmasin', 'istemiyorum', 'yok et', 'gotur', 'iptal', 'vazgec') || (!renderWord && has(t, 'cikar'))
  const room = t.match(ROOM_RE)
  const roomK = room && roomKind(room[1])
  if (room) t = t.replace(room[1], ' ') // "yatak odasına" eşya adı "yatak" sayılmasın

  // renkler cümle cümle: "çatıyı antrasit yap, duvarları beyaz boya" iki ayrı renk
  for (const part of t.split(/,|\.| ve | sonra | ayrica | ama /)) {
    if (has(part, 'cati')) {
      const rc = ROOF_COLOR_WORDS.find(([w]) => part.includes(w))
      if (rc) out.push({ kind: 'roofColor', value: rc[1] })
    } else if (has(part, 'duvar', 'boya', 'renk', 'cephe') && !/bahce\w* duvar|\bcit/.test(part)) {
      const color = Object.keys(WALL_COLORS).find((c) => part.includes(c))
      if (color || (removing && has(part, 'renk', 'boya'))) out.push({ kind: 'wallColor', value: removing ? '' : color })
    }
  }
  if (has(t, 'cati')) {
    const type = ROOF_TYPES.find(([w]) => t.includes(w))
    // yalnızca renk söylendiyse tür değişmez (çatı yoksa runCommand kırma çatı kurar)
    if (removing) out.push({ kind: 'roof', value: '' })
    // çatıya panel/baca/renk istendiyse tür değişmez
    else if (type || !(out.some((a) => a.kind === 'roofColor') || /gunes (?:panel|enerji)|solar|fotovoltaik|\bbaca/.test(t))) out.push({ kind: 'roof', value: type?.[1] ?? 'kirma' })
  }
  // "modern tek eğimli çatı": çatıyı anlatır, iç mekân stili değil
  const styleText = t.split(/,|\.| ve /).filter((p) => !has(p, 'cati')).join(' ')
  const style = STYLE_WORDS.find(([w]) => styleText.includes(w))
  if (style) out.push({ kind: 'style', id: style[1] })
  const light = LIGHT_WORDS.find(([w]) => t.includes(w))
  if (light) out.push({ kind: 'lighting', id: light[1] })

  // katlar: dubleks/tripleks plansız üst kat; "üst kat planı yükle" dosya seçimi
  if (/kat\w* plan\w*|plan\w* (?:yukle|sec)\w*.*kat|farkli .*kat/.test(t)) out.push({ kind: 'floorPlan' })
  else if (removing && /dubleks|tripleks|ust kat|katlari|ikinci kat/.test(t)) out.push({ kind: 'floors', value: 0 })
  else if (/tek katli|tek kat /.test(t)) out.push({ kind: 'floors', value: 0 })
  else if (/tripleks|uc katli|3 katli|ucuncu kat/.test(t)) out.push({ kind: 'floors', value: 2 })
  else if (/dubleks|iki katli|2 katli|ikinci kat|ust kat|cift katli/.test(t)) out.push({ kind: 'floors', value: 1 })
  else if (/kat (?:ekle|cik|yap|art)\w*|bir kat daha|kat daha|yeni kat|ustune kat/.test(t)) out.push({ kind: 'floors', value: '+1' })
  if (/asansor\w*/.test(t)) out.push({ kind: 'elevator', value: !removing })
  if (/merdiven\w*/.test(t) && !out.some((a) => a.kind === 'floors')) out.push({ kind: 'stairs', value: !removing })

  // bahçe öğeleri (eşleşen söz metinden çıkarılır: "bahçe masası" eşya masa sayılmasın)
  for (const [key, re] of GARDEN_FEATURES) {
    if ((key === 'flowers' || key === 'lights') && roomK && !has(t, 'bahce')) continue // "salona çiçek/lamba koy" iç mekân eşyasıdır
    const m = t.match(re)
    if (!m) continue
    out.push({ kind: 'garden', key, value: !removing })
    t = t.replace(m[0], ' ')
  }
  const trees = []
  for (const [w, k] of TREE_WORDS) {
    const m = t.match(new RegExp(`(?:\\b(\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s+(?:tane |adet )?(?:\\w+ )?)?\\b${w}\\w*`))
    if (!m || (k === 'agac' && trees.length)) continue // "5 çam ağacı": "ağaç" ayrıca sayılmaz
    if (k === 'cam' && !has(t, 'agac', 'bahce')) continue // "cam" pencere camı da olabilir
    trees.push({ kind: k, count: Math.min(MAX_TREES, Number(m[1] ? NUMBER_WORDS[m[1]] ?? m[1] : DEFAULT_TREES)) })
    t = t.replace(m[0], ' ')
  }
  if (trees.length || (removing && has(t, 'agac'))) out.push({ kind: 'trees', value: removing ? [] : trees })
  // "bahçeyi düzenle/güzelleştir": hazır modern bahçe takımı
  if (!removing && /bahce\w* (?:duzenle|guzellestir|yap|tasarla|hazirla|dose)|peyzaj/.test(t) && !out.some((a) => a.kind === 'garden' || a.kind === 'trees')) out.push({ kind: 'gardenKit' })

  // "duvar 300" (cm) ya da "tavan yüksekliği 2,8 metre"
  const wall = t.match(/(?:duvar|tavan|yukseklik)\D{0,30}(\d{3})\b/)
  const wallM = t.match(/(?:duvar|tavan|yukseklik)\D{0,30}(\d(?:[.,]\d+)?)\s*(?:m\b|metre)/)
  if (wall) out.push({ kind: 'wall', cm: Number(wall[1]) })
  else if (wallM) out.push({ kind: 'wall', cm: Math.round(Number(wallM[1].replace(',', '.')) * 100) })

  // boyut: "koltuğu büyüt", "eşyaları %20 küçült", "yatağı gerçek ölçüsüne döndür"; yalnızca geçtiği cümle parçasına uygulanır
  // ("salona piyano koy, koltuğu büyüt": piyano eklenir, koltuk büyür)
  const RESIZE = /buyut|kucult|daha buyuk|daha kucuk|buyuk olsun|kucuk olsun|gercek olcu|normal boyut|orijinal boyut|eski boyut/
  const resizePart = t.split(/,| sonra | ayrica /).find((p) => RESIZE.test(p))
  let resizeAct = null // eklemelerden sonra uygulanır ("piyano koy, piyanoyu büyüt")
  if (resizePart) {
    const r = resizePart
    const pct = Number(r.match(/%\s*(\d+)|(\d+)\s*%|yuzde (\d+)/)?.slice(1).find(Boolean) ?? 0)
    const grow = !/kucult|kucuk/.test(r)
    const factor = /gercek olcu|normal boyut|orijinal boyut|eski boyut/.test(r) ? 0
      : /iki kat|2 kat|iki misli/.test(r) ? (grow ? 2 : 0.5) : /yari/.test(r) ? 0.5
      : pct ? (grow ? 1 + pct / 100 : 1 - pct / 100) : grow ? 1.2 : 1 / 1.2
    resizeAct = { kind: 'resize', type: findItems(r)[0]?.type ?? null, room: roomK, factor }
    t = t.replace(r, ' ')
  }
  const found = findItems(t)
  const item = found[0] && [null, found[0].type]
  // "çatı ekle"/"gece ışığı ekle" eşya demek değil: genel döşeme için eşya/döşe sözcüğü ya da oda adı gerekir
  const putWord = has(t, 'koy', 'ekle', 'yerlestir', 'yukle', 'doldur', 'donat')
  const wholeHouse = has(t, 'her oda', 'tum oda', 'butun oda', 'odalar', 'evin her', 'evin tamam', 'her yer', 'tum ev', 'butun ev', 'komple', 'evi ')
  const furnishWord = has(t, 'esya', 'mobilya', 'dose', 'dekore', 'donat') || ((roomK || wholeHouse) && putWord)
  if (resizePart && !found.length) {
    // boyut komutu tek başına: başka eşya eylemi yok
  } else if (removing && item && !has(t, 'esya', 'mobilya')) out.push({ kind: 'remove', type: item[1], room: roomK })
  else if (removing && has(t, 'esya', 'mobilya')) out.push({ kind: 'clear', room: roomK })
  else if (item && !removing) for (const f of found) out.push({ kind: 'add', type: f.type, room: roomK, count: f.count })
  else if (furnishWord && !removing) out.push({ kind: 'furnish', room: roomK })
  for (const [re, label] of UNSUPPORTED) if (re.test(t) && !out.length) out.push({ kind: 'unsupported', label })
  if (resizeAct) out.push(resizeAct)
  if (renderWord) out.push({ kind: 'render' })
  return out
}

export function inPoly([x, y], poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const MIN_ROOM_M2 = 2.5 // koridor/balkon gibi küçük alanlar döşenmez

// Adı olmayan odaların türünü büyüklüğe göre tahmin eder: en büyük salon, en küçük banyo, sonraki mutfak, kalanı yatak odası
// shortcut: alan sırası tahmini; yanlışsa kullanıcı Ölçü sekmesinde oda adı verir
function guessKinds(rooms) {
  const bySize = [...rooms].sort((a, b) => b.area_px - a.area_px)
  const kinds = {}
  bySize.forEach((r, i) => {
    const fromEnd = bySize.length - 1 - i
    kinds[r.id] = i === 0 ? 'salon' : fromEnd === 0 && bySize.length > 2 ? 'banyo' : fromEnd === 1 && bySize.length > 3 ? 'mutfak' : 'yatak'
  })
  return kinds
}

// Komutun hedeflediği odalar: önce verilen adlar, yoksa tahmin; kind yoksa bütün ev
export function targetRooms(analysis, names, kind) {
  const m2 = (r) => r.area_px / analysis.scale_px_per_cm ** 2 / 10000
  const rooms = analysis.rooms.filter((r) => r.polygon.length >= 3 && m2(r) >= MIN_ROOM_M2)
  const named = rooms.filter((r) => roomKind(names[r.id]))
  const guess = guessKinds(rooms.filter((r) => !roomKind(names[r.id])))
  const all = rooms.map((r) => (roomKind(names[r.id]) ? { r, kind: roomKind(names[r.id]) } : { r, kind: guess[r.id], guessed: true }))
  if (!kind) return all
  const exact = named.filter((r) => roomKind(names[r.id]) === kind)
  return exact.length ? exact.map((r) => ({ r, kind })) : all.filter((x) => x.kind === kind)
}

const center = (a, r) => [r.center[0] * a.width, r.center[1] * a.height]
// arkası duvara dayanan eşyalar: takımdaki yerinden arkasına doğru duvara kadar itilir
const WALL_BACKED = new Set(['tv', 'koltuk', 'kose-koltuk', 'tezgah', 'buzdolabi', 'firin', 'cift-yatak', 'tek-yatak', 'komodin', 'lavabo', 'klozet', 'dolap', 'kitaplik', 'calisma-masasi', 'konsol', 'sifonyer', 'kuvet', 'bulasik', 'camasir'])
const WALL_GAP_CM = 3
function snapToWall(a, r, it) {
  const c = CATALOG.find((x) => x.type === it.type)
  const k = a.scale_px_per_cm
  const rad = (it.rot * Math.PI) / 180
  const [bx, by] = [Math.sin(rad), -Math.cos(rad)] // eşyanın arkası (önü planda +y, döndürülünce döner)
  const [hw, hd] = [(c.w / 2) * k, (c.d / 2 + WALL_GAP_CM) * k]
  const backOk = (x, y) => [-1, 0, 1].every((f) => inPoly([x + bx * hd - by * hw * f * 0.95, y + by * hd + bx * hw * f * 0.95], r.polygon))
  if (!backOk(it.x, it.y)) return it // takım yeri zaten taşıyorsa dokunma
  let { x, y } = it
  for (let i = 0; i < 400 && backOk(x + bx * 5 * k, y + by * 5 * k); i++) [x, y] = [x + bx * 5 * k, y + by * 5 * k]
  return { ...it, x: Math.round(x), y: Math.round(y) }
}
const place = (a, r, [type, dx, dy, rot]) => {
  const [cx, cy] = center(a, r)
  const it = { type, x: Math.round(cx + dx * a.scale_px_per_cm), y: Math.round(cy + dy * a.scale_px_per_cm), rot }
  return WALL_BACKED.has(type) ? snapToWall(a, r, it) : it
}

// Eşyanın plandaki yarıçapı (px): ayak izinin yarı köşegeni, ölçek dahil
const radius = (a, it) => {
  const c = CATALOG.find((x) => x.type === it.type)
  return c ? (Math.hypot(c.w, c.d) / 2) * (it.s ?? 1) * a.scale_px_per_cm : 0
}

// Odada boş yer: 30 cm ızgarada, tamamen oda içinde ve diğer eşyalara çarpmayan, duvara en yakın nokta.
// shortcut: daire yaklaşımı (dikdörtgen çarpışma yok); yer yoksa oda ortası
function freeSpot(a, r, items, type) {
  const me = radius(a, { type })
  const xs = r.polygon.map((p) => p[0])
  const ys = r.polygon.map((p) => p[1])
  const step = 30 * a.scale_px_per_cm
  const [cx, cy] = center(a, r)
  let best = null
  for (let x = Math.min(...xs) + me; x <= Math.max(...xs) - me; x += step) {
    for (let y = Math.min(...ys) + me; y <= Math.max(...ys) - me; y += step) {
      const inside = [[x - me, y - me], [x + me, y - me], [x + me, y + me], [x - me, y + me]].every((p) => inPoly(p, r.polygon))
      if (!inside || items.some((it) => Math.hypot(it.x - x, it.y - y) < radius(a, it) + me)) continue
      const d = Math.hypot(x - cx, y - cy)
      if (!best || d > best.d) best = { x, y, d }
    }
  }
  const [x, y] = best ? [best.x, best.y] : [cx, cy]
  return { type, x: Math.round(x), y: Math.round(y), rot: 0 }
}

// "bahçeyi düzenle": modern, bakımlı bir bahçe
export const GARDEN_KIT = { path: true, flowers: true, hedge: true, seating: true, pergola: true, lights: true }
export const GARDEN_KIT_TREES = [{ kind: 'zeytin', count: 3 }, { kind: 'selvi', count: 4 }]

/**
 * Komutu çalıştırır. ctx: { analysis, names, furniture, state } (state: planState; bahçe, çatı, katlar)
 * Döner: { style?, lighting?, patch, render?, floor?, tab?, reply }
 * patch: planState'e eklenecek alanlar
 */
export function runCommand(text, { analysis, names = {}, furniture = [], state = {} }) {
  const actions = parseCommand(text)
  const res = { patch: {}, said: [] }
  const ready = analysis?.scale_px_per_cm && analysis.rooms
  const cur = (k) => (k in res.patch ? res.patch[k] : state[k])
  const garden = () => cur('garden') ?? {}
  let items = furniture
  for (const a of actions) {
    if (a.kind === 'render') {
      res.render = true
      res.said.push('render başlatıldı')
    } else if (a.kind === 'unsupported') {
      res.said.push(`${a.label} henüz yapılamıyor`)
    } else if (a.kind === 'floorPlan') {
      res.floor = true
      res.said.push('üst katın planını seçin; 3D sekmesinde "Diğer katlar" ile üst üste görünür')
    } else if (a.kind === 'floors') {
      const n = a.value === '+1' ? Math.min(MAX_FLOORS, (cur('extra_floors') ?? 0) + 1) : a.value
      res.patch.extra_floors = n
      res.tab = '3d'
      res.said.push(n ? `${n === 1 ? 'dubleks' : 'tripleks'} yapıldı: üst kat zemin katın kopyası, merdiven en büyük odada (farklı üst kat planı varsa "Kat ekle")` : 'ev tek katlı yapıldı')
    } else if (a.kind === 'elevator') {
      res.patch.elevator = a.value
      res.tab = '3d'
      res.said.push(a.value ? `asansör eklendi${cur('extra_floors') ? '' : ' (tek katlı evde; "dubleks yap" ile kat ekleyebilirsiniz)'}` : 'asansör kaldırıldı')
    } else if (a.kind === 'stairs') {
      if (a.value && !cur('extra_floors')) {
        res.patch.extra_floors = 1
        res.tab = '3d'
        res.said.push('merdiven için ev dubleks yapıldı')
      } else res.said.push(a.value ? 'merdiven zaten var (dubleks)' : 'merdiveni kaldırmak için "tek katlı yap" deyin')
    } else if (a.kind === 'style') {
      res.style = a.id
      res.said.push(`stil: ${a.id === 'luks' ? 'lüks' : a.id}`)
    } else if (a.kind === 'lighting') {
      res.lighting = a.id
      res.said.push('ışık değişti')
    } else if (a.kind === 'roof') {
      res.patch.roof = a.value
      res.tab = '3d'
      res.said.push(a.value ? `${ROOF_LABEL[a.value]} çatı yapıldı (3D, Yörünge)` : 'çatı kaldırıldı')
    } else if (a.kind === 'roofColor') {
      res.patch.roof_color = a.value
      if (!cur('roof')) res.patch.roof = 'kirma'
      res.tab = '3d'
      res.said.push(`çatı rengi: ${a.value}`)
    } else if (a.kind === 'garden') {
      res.patch.garden = { ...garden(), [a.key]: a.value }
      if (a.value && (a.key === 'solar' || a.key === 'chimney') && !cur('roof')) res.patch.roof = 'kirma' // panel/baca çatıya oturur
      res.tab = '3d'
      res.said.push(`${GARDEN_LABEL[a.key]} ${a.value ? 'eklendi' : 'kaldırıldı'}`)
    } else if (a.kind === 'gardenKit') {
      const g = garden()
      res.patch.garden = { ...g, ...GARDEN_KIT, trees: g.trees?.length ? g.trees : GARDEN_KIT_TREES }
      res.tab = '3d'
      res.said.push('bahçe düzenlendi: taş yol, çiçek tarhı, çit, kamelya altında oturma grubu, aydınlatma, zeytin ve selviler')
    } else if (a.kind === 'trees') {
      const g = garden()
      let list = a.value.length ? [...(g.trees ?? [])] : []
      for (const tr of a.value) {
        const old = list.find((x) => x.kind === tr.kind)
        list = old ? list.map((x) => (x === old ? { ...x, count: x.count + tr.count } : x)) : [...list, tr]
      }
      // toplam sınırı: fazlası en son eklenenden kırpılır
      let left = MAX_TREES
      list = list.map((x) => {
        const count = Math.min(x.count, left)
        left -= count
        return { ...x, count }
      }).filter((x) => x.count > 0)
      res.patch.garden = { ...g, trees: list }
      res.tab = '3d'
      res.said.push(a.value.length ? `${a.value.map((x) => `${x.count} ${TREE_NAMES[x.kind][0]}`).join(', ')} ağacı bahçeye dikildi` : 'ağaçlar kaldırıldı')
    } else if (a.kind === 'wallColor') {
      res.patch.wall_color = a.value
      res.said.push(a.value ? `duvarlar ${a.value} boyandı` : 'duvar rengi stile döndü')
    } else if (a.kind === 'wall') {
      if (a.cm < 220 || a.cm > 450) res.said.push('duvar yüksekliği 220–450 cm olmalı')
      else {
        res.patch.wall_height_cm = a.cm
        res.said.push(`duvar ${a.cm} cm`)
      }
    } else if (!ready) {
      res.said.push('eşya için önce plan analizi bitmeli')
    } else if (a.kind === 'resize' || a.kind === 'remove') {
      const rooms = a.room ? targetRooms(analysis, names, a.room) : null
      const hit = (it) => (!a.type || it.type === a.type) && (!rooms || rooms.some(({ r }) => inPoly([it.x, it.y], r.polygon)))
      const n = items.filter(hit).length
      const label = a.type ? CATALOG.find((c) => c.type === a.type).label.toLocaleLowerCase('tr') : 'eşya'
      if (!n) res.said.push(`planda ${label} yok`)
      else if (a.kind === 'remove') {
        items = items.filter((it) => !hit(it))
        res.said.push(`${n} ${label} kaldırıldı`)
      } else {
        items = items.map((it) => (hit(it) ? { ...it, s: a.factor ? clampSize((it.s ?? 1) * a.factor) : 1 } : it))
        res.said.push(a.factor ? `${n} ${label} ${a.factor > 1 ? 'büyütüldü' : 'küçültüldü'} (en az %${SIZE_MIN * 100}, en çok %${SIZE_MAX * 100})` : `${n} ${label} gerçek ölçüsüne döndü`)
      }
      res.tab = 'furnish'
    } else if (a.kind === 'clear') {
      const rooms = a.room ? targetRooms(analysis, names, a.room) : null
      items = rooms ? items.filter((it) => !rooms.some(({ r }) => inPoly([it.x, it.y], r.polygon))) : []
      res.said.push(a.room ? `${ROOM_LABEL[a.room]} boşaltıldı` : 'tüm eşyalar kaldırıldı')
    } else {
      const rooms = targetRooms(analysis, names, a.room)
      if (!rooms.length) {
        res.said.push(`"${ROOM_LABEL[a.room]}" adlı oda yok; Ölçü sekmesinde odaya ad verin`)
        continue
      }
      for (const { r, kind, guessed } of a.kind === 'add' ? rooms.slice(0, 1) : rooms.filter((x) => x.kind !== 'bos' || a.room)) {
        if (a.kind === 'add') {
          const label = CATALOG.find((c) => c.type === a.type).label.toLocaleLowerCase('tr')
          for (let i = 0; i < a.count; i++) items = [...items, freeSpot(analysis, r, items, a.type)]
          res.said.push(`${a.count > 1 ? `${a.count} ` : ''}${label} kondu (${guessed ? 'en büyük oda' : ROOM_LABEL[kind]})`)
        } else {
          // oda yeniden döşenir: içindeki eski eşyalar kaldırılır
          items = [...items.filter((it) => !inPoly([it.x, it.y], r.polygon)), ...KITS[kind].map((k) => place(analysis, r, k))]
          res.said.push(`${ROOM_LABEL[kind]}${guessed ? ' (tahmin)' : ''} döşendi`)
        }
      }
      res.tab = 'furnish'
    }
  }
  if (items !== furniture) res.patch.furniture = items
  res.reply = res.said.length
    ? res.said.join(' · ')
    : 'Anlayamadım. Örnek: "çatı ekle", "çatıyı antrasit yap", "dubleks yap", "asansör ekle", "bahçeye havuz ve 5 çam", "bahçeyi düzenle", "duvarları krem boya", "evin her odasına eşya koy", "render al".'
  if (res.reply.includes('(tahmin)')) res.reply += ' · oda türü büyüklüğe göre tahmin edildi, yanlışsa Ölçü sekmesinde odalara ad verin'
  delete res.said
  return res
}

// Planın dış/renk ayarları → render prompt'una eklenecek İngilizce ifade (SDXL İngilizce anlar)
// roomEn: oda oda render'da odanın İngilizce adı; mutfak dışında dolap/tezgâh malzemesi eklenmez
export function promptExtras(state, roomEn) {
  const g = state.garden ?? {}
  const trees = (g.trees ?? []).map((x) => `${x.count} ${TREE_NAMES[x.kind][1]} trees`)
  const garden = Object.keys(GARDEN_PROMPT).filter((k) => g[k]).map((k) => GARDEN_PROMPT[k])
  return [
    materialPrompt(state.materials, roomEn && roomEn !== 'kitchen' ? ['floor', 'door'] : undefined),
    state.wall_color && WALL_COLORS[state.wall_color] && `walls painted ${WALL_COLORS[state.wall_color][1]}`,
    state.extra_floors === 1 && 'two-storey duplex house with an interior staircase',
    state.extra_floors === 2 && 'three-storey house with an interior staircase',
    state.elevator && 'glass elevator',
    state.roof && state.roof_color && ROOF_COLORS[state.roof_color] && `${ROOF_COLORS[state.roof_color][1]} roof`,
    garden.length && `garden with ${garden.join(', ')}`,
    trees.length && `${trees.join(' and ')} in the garden`,
  ].filter(Boolean).join(', ')
}

// "Bölge düzenle": Türkçe istek → SDXL'e İngilizce tarif ("burayı beyaz mermer yap" → "white marble").
// shortcut: sözlük; tanınmayan söz atlanır, hiç tanınmazsa '' döner ve kullanıcıya örnek gösterilir
const EDIT_WORDS = [
  ['balik sirt', 'herringbone wood parquet'], ['parke', 'wooden parquet floor'], ['laminat', 'oak laminate'], ['mermer', 'polished marble'],
  ['granit', 'granite'], ['kuvars', 'quartz stone'], ['seramik', 'ceramic tiles'], ['fayans', 'ceramic tiles'], ['karo', 'patterned tiles'],
  ['mozaik', 'mosaic tiles'], ['ahsap', 'natural wood'], ['tahta', 'natural wood'], ['ceviz', 'walnut wood'], ['mese', 'oak wood'],
  ['beton', 'polished concrete'], ['tugla', 'exposed brick'], ['tas', 'natural stone'], ['duvar kagid', 'patterned wallpaper'],
  ['lambri', 'wood wall panels'], ['boya', 'painted'], ['hali', 'soft area rug'], ['kilim', 'turkish kilim rug'], ['perde', 'linen curtains'],
  ['avize', 'modern pendant chandelier'], ['lamba', 'designer lamp'], ['tablo', 'framed abstract art on the wall'], ['ayna', 'large mirror'],
  ['bitki', 'green indoor plants'], ['cicek', 'flowers in a vase'], ['kitap', 'bookshelf with books'], ['koltuk', 'modern sofa'],
  ['kanepe', 'modern sofa'], ['sandalye', 'designer chairs'], ['masa', 'wooden table'], ['yatak', 'made bed with linen bedding'],
  ['dolap', 'built-in cabinets'], ['tezgah', 'kitchen countertop'], ['cam', 'glass'], ['metal', 'brushed metal'], ['altin', 'gold accents'],
  ['pirinc', 'brass'], ['krom', 'chrome'], ['mat', 'matte finish'], ['parlak', 'glossy finish'], ['somine', 'modern fireplace'],
]
const EDIT_COLORS = { ...Object.fromEntries(Object.entries(WALL_COLORS).map(([k, v]) => [k, v[1]])), altin: 'gold', gumus: 'silver' }
export function editPrompt(text) {
  const t = ` ${fold(text)} `
  const remove = has(t, 'kaldir', 'sil', 'temizle', 'bosalt', 'yok et', 'olmasin')
  const color = Object.keys(EDIT_COLORS).find((c) => t.includes(` ${c}`))
  const things = EDIT_WORDS.filter(([w]) => t.includes(w)).map(([, en]) => en)
  if (remove && !things.length) return 'empty clean surface, nothing there'
  if (!things.length && !color) return ''
  return [color && EDIT_COLORS[color], ...new Set(things)].filter(Boolean).join(' ')
}
