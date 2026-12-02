import { useCallback, useEffect, useState } from 'react'
import { API_URL, api, apiJson, fileUrl } from './api.js'
import { MAX_BATCH, processPlan } from './batch.js'

// Açık proje yokken: kayıtlı projeler (aynı binanın katları birlikte), yedek alma ve geri yükleme.
export default function ProjectList({ onError }) {
  const [items, setItems] = useState(null)
  const [busy, setBusy] = useState(false)
  const [batch, setBatch] = useState(null) // [{ name, step, done, error }]
  const [batchStyle, setBatchStyle] = useState('modern')
  const [batchRender, setBatchRender] = useState(true)

  // Toplu yükleme: planlar sırayla işlenir (aynı anda tek render); bitince liste yenilenir
  async function runBatch(files) {
    const list = [...files].slice(0, MAX_BATCH)
    if (!list.length) return
    const rows = list.map((f) => ({ name: f.name, step: 'Sırada' }))
    setBatch(rows)
    const update = (i, patch) => setBatch((b) => b.map((r, k) => (k === i ? { ...r, ...patch } : r)))
    for (const [i, f] of list.entries()) {
      try {
        const res = await processPlan(f, { style: batchStyle, render: batchRender }, (step) => update(i, { step }))
        update(i, { step: res.note ? `Bitti · ${res.note}` : 'Bitti', done: true, id: res.project.id })
      } catch (e) {
        update(i, { step: `Hata: ${e.message}`, error: true })
      }
      load()
    }
  }

  const load = useCallback(() => {
    apiJson('/api/projects').then(setItems).catch((e) => {
      setItems([])
      onError(e.message)
    })
  }, [onError])

  useEffect(load, [load])

  async function remove(p) {
    if (!window.confirm(`"${p.name}" projesi, planı ve ${p.renders} render'ı kalıcı olarak silinsin mi? Bu geri alınamaz.`)) return
    try {
      await api(`/api/projects/${p.id}`, { method: 'DELETE' })
      setItems((xs) => xs.filter((x) => x.id !== p.id))
    } catch (e) {
      onError(e.message)
    }
  }

  async function importZip(f) {
    if (!f) return
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', f)
      const r = await apiJson('/api/projects/import', { form })
      load()
      onError('')
      window.alert(`${r.imported.length} proje içe aktarıldı.`)
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (items === null) return <div className="stage-empty"><p>Projeler yükleniyor…</p></div>
  // aynı binanın katları art arda: binanın ilk projesi grubun başı
  const groups = []
  for (const p of items) {
    const g = groups.find((x) => p.building && x.building === p.building)
    if (g) g.items.push(p)
    else groups.push({ building: p.building, items: [p] })
  }
  return (
    <section className="projects" aria-label="Projelerim">
      <div className="projects-head">
        <h2 className="label">Projelerim · {items.length}</h2>
        <span className="inline">
          {items.length > 0 && <a className="ghost" href={`${API_URL}/api/backup`} download>Tümünü yedekle</a>}
          <label className={`ghost${batch?.some((r) => !r.done && !r.error) ? ' is-disabled' : ''}`} title={`En çok ${MAX_BATCH} plan; her biri sırayla analiz edilir, döşenir ve render alınır`}>
            Toplu yükle
            <input type="file" hidden multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.dxf" disabled={batch?.some((r) => !r.done && !r.error)} onChange={(e) => { runBatch(e.target.files); e.target.value = '' }} />
          </label>
          <label className="ghost">
            {busy ? 'İçe aktarılıyor…' : 'Yedekten geri yükle'}
            <input type="file" hidden accept=".zip" disabled={busy} onChange={(e) => importZip(e.target.files[0])} />
          </label>
        </span>
      </div>
      <div className="batch-opts inline">
        Toplu yüklemede stil
        <select className="field field-sm" value={batchStyle} onChange={(e) => setBatchStyle(e.target.value)} aria-label="Toplu yükleme stili">
          {[['modern', 'Modern'], ['klasik', 'Klasik'], ['skandinav', 'Skandinav'], ['luks', 'Lüks']].map(([id, l]) => <option key={id} value={id}>{l}</option>)}
        </select>
        <label className="toggle-row"><input type="checkbox" checked={batchRender} onChange={(e) => setBatchRender(e.target.checked)} /> render da al</label>
      </div>
      {batch && (
        <ul className="batch-list" aria-label="Toplu yükleme durumu">
          {batch.map((r, i) => (
            <li key={i} className={r.error ? 'is-error' : r.done ? 'is-done' : ''}>
              <span>{r.name}</span>
              <small>{r.id ? <a href={`?p=${r.id}`}>{r.step}</a> : r.step}</small>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 ? (
        <p className="projects-empty">Henüz proje yok. Başlamak için soldan bir kat planı (PNG, JPG, PDF ya da DXF) yükleyin.</p>
      ) : (
        <ul>
          {groups.flatMap((g) =>
            g.items.map((p, i) => (
              <li key={p.id} className="project-card">
                <a href={`?p=${p.id}`}>
                  <img src={fileUrl(p.cover_url)} alt="" loading="lazy" />
                  <span className="project-card-name">{p.name}{g.items.length > 1 && <small className="floor-badge">{i + 1}/{g.items.length}. kat</small>}</span>
                  <small>{new Date(p.updated_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })} · {p.renders} render</small>
                </a>
                <a className="history-del project-export" href={`${API_URL}/api/projects/${p.id}/export`} download aria-label={`${p.name} projesini dışa aktar`} title="Dışa aktar (zip)">⭳</a>
                <button className="history-del" onClick={() => remove(p)} aria-label={`${p.name} projesini sil`}>×</button>
              </li>
            )),
          )}
        </ul>
      )}
    </section>
  )
}
