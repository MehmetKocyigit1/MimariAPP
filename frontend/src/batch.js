// Toplu yükleme: her plan için sırayla proje aç → analiz → oda adları (OCR) → tek tıkla döşe → yapay zekâ render'ı.
// Sıralı çalışır: ekran kartında aynı anda tek render (bilgisayarı yormamak için), bir plan hata verirse diğerleri devam eder.
import { api, apiJson, blobToFile, fileUrl, planForm } from './api.js'
import { promptExtras, runCommand } from './commands.js'

const POLL_MS = 1500
export const MAX_BATCH = 20 // render kuyruğu sınırı da 20

async function waitJob(s, onProgress) {
  const jid = s.job_id
  while (s.status === 'queued' || s.status === 'running') {
    onProgress?.(s)
    await new Promise((ok) => setTimeout(ok, POLL_MS))
    s = await apiJson(`/api/render/jobs/${jid}`)
  }
  if (s.status === 'error') throw new Error(s.error)
  return s.result
}

// step(name, extra): arayüze o anki adım ("Analiz", "Döşeme", "Render %40")
export async function processPlan(file, { style = 'modern', lighting = 'gunduz', render = true }, step) {
  step('Yükleniyor')
  const form = new FormData()
  form.append('file', file)
  const p = await apiJson('/api/projects', { form })
  const plan = await blobToFile(fileUrl(p.plan_url), p.name)
  step('Analiz')
  const analysis = await apiJson('/api/analyze', { form: planForm(plan, p.state) })
  if (!analysis.walls_found) return { project: p, note: 'duvar bulunamadı, döşenmedi' }
  step('Oda adları')
  const labels = await apiJson('/api/labels', { form: planForm(plan, p.state) }).catch(() => ({ names: {} }))
  step('Döşeme')
  const r = runCommand('bütün evi döşe', { analysis, names: labels.names, furniture: [], state: p.state })
  const state = { ...p.state, names: labels.names, ...r.patch }
  await api(`/api/projects/${p.id}`, { method: 'PUT', json: { state } })
  if (!render) return { project: p }
  step('Render sırada')
  const job = await apiJson('/api/render/jobs', { form: planForm(plan, state, { style, lighting, note: promptExtras(state).slice(0, 300) }) })
  const d = await waitJob(job, (s) => step(s.status === 'running' ? `Render %${Math.round(s.progress * 100)}` : `Render sırada (${s.position})`))
  const meta = { ...d }
  delete meta.image_url
  await apiJson(`/api/projects/${p.id}/renders`, { json: { image: d.image_url, meta } })
  return { project: p }
}
