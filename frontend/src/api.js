// geliştirmede ayrı backend (8000); derlenmiş sürümde (Docker) API aynı sunucudan, göreli /api/...
export const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')

// Backend'in döndürdüğü göreli dosya adreslerini (/api/...) tam adrese çevirir; data: adresleri olduğu gibi
export const fileUrl = (u) => (u?.startsWith('/') ? `${API_URL}${u}` : u)

export async function api(path, { form, json, method } = {}) {
  let r
  try {
    r = await fetch(`${API_URL}${path}`, {
      method: method ?? (form || json ? 'POST' : 'GET'),
      body: form ?? (json ? JSON.stringify(json) : undefined),
      headers: json ? { 'Content-Type': 'application/json' } : undefined,
    })
  } catch {
    throw new Error('Sunucuya ulaşılamıyor. Backend çalışıyor mu?')
  }
  if (!r.ok) {
    const d = await r.json().catch(() => ({}))
    throw new Error(d.detail ?? `Sunucu hatası (${r.status})`)
  }
  return r
}

export const apiJson = async (path, opts) => (await api(path, opts)).json()

// Plan + kaydedilmiş düzenleme durumundan backend formu (analiz, render, DXF ortak)
export function planForm(file, state, extra = {}) {
  const f = new FormData()
  f.append('file', file)
  if (state.scale) {
    f.append('ref', state.scale.pts.flat().map((v) => v.toFixed(4)).join(','))
    f.append('ref_cm', state.scale.cm)
  }
  if (state.segments) f.append('segments', JSON.stringify(state.segments))
  if (state.opening_kinds?.length) f.append('opening_kinds', JSON.stringify(state.opening_kinds))
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') f.append(k, v)
  return f
}

// Yakalanmamış arayüz hatasını sunucu kaydına gönderir; gönderilemezse sessizce geçer
let reported = 0
export function reportError(message, stack, where) {
  if (reported++ > 20) return // aynı hata döngüde tekrarlanırsa kaydı doldurmasın
  fetch(`${API_URL}/api/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: String(message).slice(0, 500), stack: String(stack ?? '').slice(0, 2000), where }),
  }).catch(() => {})
}

export async function blobToFile(url, name) {
  const b = await (await fetch(url)).blob()
  return new File([b], name, { type: b.type })
}
