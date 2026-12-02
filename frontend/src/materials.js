// Malzeme seçici: zemin, mutfak dolabı, tezgâh. Her seçenek: [ad, render prompt'u (İngilizce), 3D rengi, 3D dokusu]
// Doku türleri textures.js'te çizilir (wood | tile | marble | herringbone | plain)
export const MATERIALS = {
  floor: {
    label: 'Zemin',
    options: {
      laminat: ['Meşe laminat', 'light oak laminate flooring', 0xc39a6b, 'wood'],
      seramik: ['Gri seramik 60×120', 'large format light grey porcelain floor tiles', 0xc2c0bb, 'tile'],
      parke: ['Ceviz balıksırtı parke', 'walnut herringbone hardwood parquet floor', 0x7a5236, 'herringbone'],
      mermer: ['Beyaz mermer', 'polished white marble floor with soft grey veins', 0xeeebe6, 'marble'],
    },
  },
  cabinet: {
    label: 'Mutfak dolabı',
    options: {
      beyaz: ['Beyaz mat', 'white matte handleless kitchen cabinets', 0xefede8, 'plain'],
      mese: ['Meşe kaplama', 'natural oak veneer kitchen cabinets', 0xb48b5d, 'wood'],
      antrasit: ['Antrasit lake', 'anthracite lacquered kitchen cabinets', 0x3c3e42, 'plain'],
      ceviz: ['Ceviz', 'dark walnut wood kitchen cabinets', 0x5b3c29, 'wood'],
    },
  },
  door: {
    label: 'Kapılar',
    options: {
      beyaz: ['Beyaz lake (modern)', 'modern white lacquered flush interior doors with black lever handles', 0xf3f2ee, 'plain'],
      ceviz: ['Ceviz kaplama', 'walnut veneer flush interior doors with brushed steel handles', 0x5b3c29, 'wood'],
      klasik: ['Klasik panelli', 'classic white raised-panel interior doors with brass handles', 0xf1ede4, 'plain'],
      antrasit: ['Antrasit (modern)', 'anthracite modern interior doors with slim black handles', 0x3c3e42, 'plain'],
      cam: ['Cam, siyah alüminyum', 'glass interior doors with slim black aluminium frames', 0x26272a, 'glass'],
    },
  },
  counter: {
    label: 'Tezgâh',
    options: {
      laminat: ['Laminat', 'laminate kitchen countertop', 0xd5d0c7, 'plain'],
      kuvars: ['Beyaz kuvars', 'white quartz kitchen countertop', 0xf3f2ef, 'plain'],
      granit: ['Siyah granit', 'black granite kitchen countertop', 0x29292b, 'marble'],
      mermer: ['Calacatta mermer', 'calacatta marble kitchen countertop with gold veins', 0xf2efea, 'marble'],
    },
  },
}

// Hazır paketler: alıcı tek tıkla seçer; sonra tek tek değiştirilebilir
export const PACKAGES = {
  standart: { label: 'Standart', floor: 'laminat', cabinet: 'beyaz', counter: 'laminat', door: 'beyaz' },
  luks: { label: 'Lüks', floor: 'mermer', cabinet: 'ceviz', counter: 'mermer', door: 'ceviz' },
}

export const PARTS = Object.keys(MATERIALS)

// Seçimin hangi pakete denk geldiği ('' = özel karışım ya da seçim yok)
export const packageOf = (m = {}) => Object.keys(PACKAGES).find((k) => PARTS.every((p) => PACKAGES[k][p] === m[p])) ?? ''

// 3D için: parça → { color, tex } (seçim yoksa null: stil rengi kullanılır)
export const material = (m = {}, part) => {
  const o = MATERIALS[part].options[m[part]]
  return o ? { color: o[2], tex: o[3] } : null
}

// render prompt'u: "light oak laminate flooring, white matte ... "
// parts: oda oda render'da yatak odasına "mermer tezgâh" gitmesin diye yalnızca o odayı ilgilendirenler
export const materialPrompt = (m = {}, parts = PARTS) => parts.map((p) => MATERIALS[p].options[m[p]]?.[1]).filter(Boolean).join(', ')
