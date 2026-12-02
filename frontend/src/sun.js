// Gerçek güneş yönü: şehir enlemi + ay + saat → güneşin yüksekliği ve yönü (basit astronomi, ±1° yeterli).
// shortcut: güneş saati = yerel saat varsayılır (Türkiye UTC+3, boylam farkı ~±30 dk kayma yapar)
export const CITIES = {
  istanbul: ['İstanbul', 41.0], ankara: ['Ankara', 39.9], izmir: ['İzmir', 38.4], antalya: ['Antalya', 36.9],
  bursa: ['Bursa', 40.2], konya: ['Konya', 37.9], adana: ['Adana', 37.0], trabzon: ['Trabzon', 41.0],
  erzurum: ['Erzurum', 39.9], diyarbakir: ['Diyarbakır', 37.9],
}
export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
export const DEFAULT_SUN = { city: 'istanbul', month: 6, hour: 14, north: 0 }

const rad = Math.PI / 180

// → { elevation, azimuth } derece; azimut kuzeyden saat yönünde (90 = doğu)
export function sunPosition(lat, month, hour) {
  const day = Math.round((month - 1) * 30.4 + 15)
  const decl = 23.44 * Math.sin(((2 * Math.PI) / 365) * (284 + day))
  const H = 15 * (hour - 12)
  const sinAlt = Math.sin(lat * rad) * Math.sin(decl * rad) + Math.cos(lat * rad) * Math.cos(decl * rad) * Math.cos(H * rad)
  const elevation = Math.asin(sinAlt) / rad
  const az = Math.atan2(Math.sin(H * rad), Math.cos(H * rad) * Math.sin(lat * rad) - Math.tan(decl * rad) * Math.cos(lat * rad)) / rad + 180
  return { elevation, azimuth: (az + 360) % 360 }
}

// 3D sahnede güneşin konumu (x, y, z). north: planda kuzeyin yönü, planın yukarısından saat yönünde derece.
// Planın yukarısı -z, sağı +x.
export function sunVector({ city, month, hour, north }, dist = 20) {
  const { elevation, azimuth } = sunPosition(CITIES[city]?.[1] ?? 39, month, hour)
  const th = (azimuth + north) * rad
  const h = Math.cos(elevation * rad) * dist
  return { pos: [Math.sin(th) * h, Math.sin(elevation * rad) * dist, -Math.cos(th) * h], elevation }
}
