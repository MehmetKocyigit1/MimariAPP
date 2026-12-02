import { describe, expect, it } from 'vitest'
import { editPrompt, parseCommand, promptExtras, runCommand } from './commands.js'

// 2 oda: büyük (sol) ve küçük (sağ); 1 px = 1 cm
const sq = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]]
const analysis = {
  width: 1000, height: 500, scale_px_per_cm: 1,
  rooms: [
    { id: 1, center: [0.25, 0.5], area_px: 250000, polygon: sq(0, 0, 500) },
    { id: 2, center: [0.7, 0.5], area_px: 90000, polygon: sq(550, 100, 300) },
  ],
}

describe('komutlar', () => {
  it('Türkçe karakterli ve karaktersiz yazımı anlar', () => {
    expect(parseCommand('Çatı ekle')).toEqual([{ kind: 'roof', value: 'kirma' }])
    expect(parseCommand('beşik çatı yap')).toEqual([{ kind: 'roof', value: 'besik' }])
    expect(parseCommand('duz cati olsun')).toEqual([{ kind: 'roof', value: 'duz' }])
    expect(parseCommand('çatıyı kaldır')).toEqual([{ kind: 'roof', value: '' }])
    expect(parseCommand('Stili İskandinav yap, gece ışığı')).toEqual([{ kind: 'style', id: 'skandinav' }, { kind: 'lighting', id: 'gece' }])
    expect(parseCommand('duvar yüksekliği 300 olsun')).toEqual([{ kind: 'wall', cm: 300 }])
  })

  it('"yatak odası" oda, "yatak" eşya olarak ayrılır', () => {
    expect(parseCommand('yatak odasını döşe')).toEqual([{ kind: 'furnish', room: 'yatak' }])
    expect(parseCommand('yatak odasına 2 komodin koy')).toEqual([{ kind: 'add', type: 'komodin', room: 'yatak', count: 2 }])
  })

  it('adsız planda salon en büyük odaya döşenir, ikinci komut eskiyi değiştirir', () => {
    const r = runCommand('salonu döşe', { analysis, names: {}, furniture: [] })
    expect(r.tab).toBe('furnish')
    expect(r.patch.furniture.length).toBe(6)
    expect(r.patch.furniture.every((f) => f.x < 500)).toBe(true)
    // bütün ev: salon yeniden kurulur (çoğalmaz, 6) + küçük oda yatak odası sayılır (3 eşya)
    const again = runCommand('eşya yerleştir', { analysis, names: {}, furniture: r.patch.furniture })
    expect(again.patch.furniture.length).toBe(9)
  })

  it('adı verilen odaya yerleştirir, ad yoksa uyarır', () => {
    const r = runCommand('mutfağa buzdolabı koy', { analysis, names: { 2: 'Mutfak' }, furniture: [] })
    // boş yere, duvara yakın, tamamen oda içinde (buzdolabı 70×70: yarı köşegen ~50 px)
    const [f] = r.patch.furniture
    expect(f.type).toBe('buzdolabi')
    expect(f.x - 49 >= 550 && f.x + 49 <= 850 && f.y - 49 >= 100 && f.y + 49 <= 400).toBe(true)
    expect(Math.hypot(f.x - 700, f.y - 250)).toBeGreaterThan(50)
    expect(runCommand('banyoyu döşe', { analysis, names: {}, furniture: [] }).reply).toMatch(/Ölçü sekmesinde/)
  })

  it('eşya kaldırma ve anlaşılmayan komut', () => {
    const furniture = [{ type: 'sehpa', x: 100, y: 100, rot: 0 }, { type: 'sehpa', x: 700, y: 250, rot: 0 }]
    expect(runCommand('salondaki eşyaları kaldır', { analysis, furniture }).patch.furniture).toEqual([furniture[1]])
    expect(runCommand('bütün eşyaları sil', { analysis, furniture }).patch.furniture).toEqual([])
    expect(runCommand('merhaba', { analysis }).reply).toMatch(/Anlayamadım/)
  })
})

describe('serbest cümleler', () => {
  // 4 oda: 25, 9, 6, 4 m²
  const rooms = [[0, 500], [600, 300], [1000, 245], [1300, 200]].map(([x, s], i) => ({ id: i + 1, center: [(x + s / 2) / 1600, s / 2 / 600], area_px: s * s, polygon: sq(x, 0, s) }))
  const house = { width: 1600, height: 600, scale_px_per_cm: 1, rooms }

  it('"evin her kısmına eşya yükle" bütün odaları türünü tahmin ederek döşer', () => {
    expect(parseCommand('evin her kısmına eşya yükle')).toEqual([{ kind: 'furnish', room: null }])
    const r = runCommand('her odaya mobilya koy', { analysis: house })
    const types = r.patch.furniture.map((f) => f.type)
    expect(types).toEqual(expect.arrayContaining(['koltuk', 'cift-yatak', 'tezgah', 'klozet']))
    expect(r.reply).toMatch(/tahmin/)
  })

  it('verilen ad tahminin önüne geçer; "dubleks yap" plansız üst kat kurar', () => {
    const r = runCommand('banyoyu döşe', { analysis: house, names: { 2: 'Banyo' } })
    expect(r.patch.furniture.every((f) => f.x >= 600 && f.x <= 900)).toBe(true)
    expect(runCommand('evi dubleks yap', { analysis: house }).patch.extra_floors).toBe(1)
    expect(runCommand('üst kat planını yükle', { analysis: house }).floor).toBe(true)
  })
})

describe('farklı söyleyişler', () => {
  it.each([
    ['sade bir tarz olsun', [{ kind: 'style', id: 'modern' }]],
    ['sadece salonu döşe', [{ kind: 'furnish', room: 'salon' }]],
    ['geleneksel yap, akşam olsun', [{ kind: 'style', id: 'klasik' }, { kind: 'lighting', id: 'gun_batimi' }]],
    ['tavan yüksekliği 2,8 metre olsun', [{ kind: 'wall', cm: 280 }]],
    ['bütün odaları donat', [{ kind: 'furnish', room: null }]],
    ['ebeveyn odasına gardırop koy', [{ kind: 'add', type: 'dolap', room: 'yatak', count: 1 }]],
    ['koltuğu çıkar ve eşyaları götür', [{ kind: 'clear', room: null }]],
    ['çatı ekle ve görsel çıkar', [{ kind: 'roof', value: 'kirma' }, { kind: 'render' }]],
  ])('"%s"', (text, expected) => {
    expect(parseCommand(text)).toEqual(expected)
  })
})

describe('bahçe ve duvar rengi', () => {
  it.each([
    ['bahçeye havuz ekle', [{ kind: 'garden', key: 'pool', value: true }]],
    ['havuzu kaldır', [{ kind: 'garden', key: 'pool', value: false }]],
    ['bahçe duvarı yap', [{ kind: 'garden', key: 'wall', value: true }]],
    ['bahçeye 5 çam ağacı dik', [{ kind: 'trees', value: [{ kind: 'cam', count: 5 }] }]],
    ['bahçeye üç zeytin ve iki palmiye ekle', [{ kind: 'trees', value: [{ kind: 'palmiye', count: 2 }, { kind: 'zeytin', count: 3 }] }]],
    ['bahçeye ağaç ekle', [{ kind: 'trees', value: [{ kind: 'agac', count: 4 }] }]],
    ['ağaçları kaldır', [{ kind: 'trees', value: [] }]],
    ['duvarları açık mavi boya', [{ kind: 'wallColor', value: 'acik mavi' }]],
    ['kırmızı koltuk koy', [{ kind: 'add', type: 'koltuk', room: null, count: 1 }]],
    ['bahçe duvarı ekle ve duvarları beyaz yap', [{ kind: 'wallColor', value: 'beyaz' }, { kind: 'garden', key: 'wall', value: true }]],
  ])('"%s"', (text, expected) => {
    expect(parseCommand(text)).toEqual(expected)
  })

  it('ağaçlar birikir, prompt İngilizce eklenir', () => {
    const garden = { trees: [{ kind: 'cam', count: 3 }] }
    const r = runCommand('bahçeye 2 çam ve havuz ekle', { analysis, state: { garden } })
    expect(r.patch.garden).toEqual({ pool: true, trees: [{ kind: 'cam', count: 5 }] })
    expect(promptExtras({ wall_color: 'krem', garden: r.patch.garden })).toBe('walls painted cream, garden with swimming pool, 5 pine trees in the garden')
  })
})

describe('ev ve bahçe: her şey', () => {
  it.each([
    ['dubleks olsun', [{ kind: 'floors', value: 1 }]],
    ['evi iki katlı yap', [{ kind: 'floors', value: 1 }]],
    ['3 katlı olsun', [{ kind: 'floors', value: 2 }]],
    ['bir kat daha ekle', [{ kind: 'floors', value: '+1' }]],
    ['tek katlı yap', [{ kind: 'floors', value: 0 }]],
    ['dubleksi kaldır', [{ kind: 'floors', value: 0 }]],
    ['asansör koy', [{ kind: 'elevator', value: true }]],
    ['merdiven ekle', [{ kind: 'stairs', value: true }]],
    ['modern tek eğimli çatı yap', [{ kind: 'roof', value: 'tek' }]],
    ['çatıyı antrasit yap', [{ kind: 'roofColor', value: 'antrasit' }]],
    ['çatıyı antrasit yap, duvarları beyaz boya', [{ kind: 'roofColor', value: 'antrasit' }, { kind: 'wallColor', value: 'beyaz' }]],
    ['beşik çatı olsun', [{ kind: 'roof', value: 'besik' }]],
    ['bahçeye güller ve lavanta ek', [{ kind: 'garden', key: 'flowers', value: true }]],
    ['salona çiçek koy', [{ kind: 'add', type: 'bitki', room: 'salon', count: 1 }]],
    ['bahçeye çit çek', [{ kind: 'garden', key: 'hedge', value: true }]],
    ['kapıdan eve taş yol yap', [{ kind: 'garden', key: 'path', value: true }]],
    ['bahçeye kamelya ve mangal koy', [{ kind: 'garden', key: 'pergola', value: true }, { kind: 'garden', key: 'bbq', value: true }]],
    ['bahçe masası koy', [{ kind: 'garden', key: 'seating', value: true }]],
    ['havuz başına şezlong koy', [{ kind: 'garden', key: 'pool', value: true }, { kind: 'garden', key: 'loungers', value: true }]],
    ['çatıya güneş paneli koy', [{ kind: 'garden', key: 'solar', value: true }]],
    ['bahçeyi düzenle', [{ kind: 'gardenKit' }]],
    ['garaj ekle', [{ kind: 'unsupported', label: 'garaj/otopark' }]],
  ])('"%s"', (text, expected) => {
    expect(parseCommand(text)).toEqual(expected)
  })

  it('çatı rengi çatı yoksa kırma çatı kurar; bahçe takımı ağaç da diker', () => {
    const r = runCommand('çatıyı antrasit yap', { analysis, state: {} })
    expect(r.patch).toEqual({ roof_color: 'antrasit', roof: 'kirma' })
    const k = runCommand('bahçeyi güzelleştir', { analysis, state: {} })
    expect(k.patch.garden.path && k.patch.garden.flowers && k.patch.garden.trees.length).toBeTruthy()
    expect(runCommand('bir kat daha ekle', { analysis, state: { extra_floors: 2 } }).patch.extra_floors).toBe(2) // en çok tripleks
  })
})

describe('eşya boyutu ve yeni eşyalar', () => {
  it.each([
    ['koltuğu büyüt', [{ kind: 'resize', type: 'koltuk', room: null, factor: 1.2 }]],
    ['yatağı %30 küçült', [{ kind: 'resize', type: 'cift-yatak', room: null, factor: 0.7 }]],
    ['eşyaları iki kat büyüt', [{ kind: 'resize', type: null, room: null, factor: 2 }]],
    ['dolabı gerçek ölçüsüne döndür', [{ kind: 'resize', type: 'dolap', room: null, factor: 0 }]],
    ['salondaki koltuğu kaldır', [{ kind: 'remove', type: 'koltuk', room: 'salon' }]],
    ['salona köşe koltuk koy', [{ kind: 'add', type: 'kose-koltuk', room: 'salon', count: 1 }]],
    ['mutfağa ada ve 2 fırın ekle', [{ kind: 'add', type: 'ada', room: 'mutfak', count: 1 }, { kind: 'add', type: 'firin', room: 'mutfak', count: 2 }]],
    ['çocuk odasına ranza koy', [{ kind: 'add', type: 'ranza', room: 'cocuk', count: 1 }]],
    ['salona lamba koy', [{ kind: 'add', type: 'lambader', room: 'salon', count: 1 }]],
    ['bilgisayar masası ekle', [{ kind: 'add', type: 'calisma-masasi', room: null, count: 1 }]],
  ])('"%s"', (text, expected) => {
    expect(parseCommand(text)).toEqual(expected)
  })

  it('boyut sınırlar içinde kalır, gerçek ölçüye döner', () => {
    const furniture = [{ type: 'koltuk', x: 100, y: 100, rot: 0, s: 1.9 }, { type: 'sehpa', x: 120, y: 100, rot: 0 }]
    const r = runCommand('koltuğu büyüt', { analysis, furniture })
    expect(r.patch.furniture[0].s).toBe(2)
    expect(r.patch.furniture[1].s).toBeUndefined()
    expect(runCommand('eşyaları normal boyuta getir', { analysis, furniture }).patch.furniture.map((f) => f.s)).toEqual([1, 1])
    expect(runCommand('piyanoyu büyüt', { analysis, furniture }).reply).toMatch(/planda piyano yok/)
  })
})

it('aynı cümlede ekle + büyüt: önce eklenir, sonra büyür', () => {
  expect(parseCommand('salona köşe koltuk ve piyano koy, piyanoyu %30 büyüt')).toEqual([
    { kind: 'add', type: 'kose-koltuk', room: 'salon', count: 1 },
    { kind: 'add', type: 'piyano', room: 'salon', count: 1 },
    { kind: 'resize', type: 'piyano', room: 'salon', factor: 1.3 },
  ])
})

it('art arda eklenen eşyalar üst üste binmez', () => {
  const r = runCommand('salona 3 puf koy', { analysis, names: {}, furniture: [] })
  const [a, b, c] = r.patch.furniture
  for (const [p, q] of [[a, b], [a, c], [b, c]]) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(70)
})

describe('editPrompt (bölge düzenle)', () => {
  it('Türkçe isteği İngilizce tarife çevirir', () => {
    expect(editPrompt('burayı beyaz mermer yap')).toBe('white polished marble')
    expect(editPrompt('zemine ceviz parke döşe')).toMatch(/walnut wood/)
    expect(editPrompt('buraya bitki koy')).toBe('green indoor plants')
    expect(editPrompt('bunu kaldır')).toMatch(/empty/)
    expect(editPrompt('güzel olsun')).toBe('')
  })
})

describe('malzeme prompt\'u', () => {
  const state = { materials: { floor: 'mermer', cabinet: 'ceviz', counter: 'mermer' } }
  it('bütün ev render\'ında hepsi, yatak odasında yalnızca zemin', () => {
    expect(promptExtras(state)).toMatch(/walnut wood kitchen cabinets/)
    expect(promptExtras(state, 'bedroom')).not.toMatch(/kitchen/)
    expect(promptExtras(state, 'kitchen')).toMatch(/countertop/)
  })
})
