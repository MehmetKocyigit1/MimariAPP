import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { api, apiJson, blobToFile, fileUrl, planForm, reportError } from './api.js'
import BeforeAfter from './BeforeAfter.jsx'
import { promptExtras, runCommand } from './commands.js'
import { OPEN_LABEL, cutWall, floorLayout } from './doors.js'
import { CATALOG } from './furniture.js'
import Customize from './Customize.jsx'
import Structure from './Structure.jsx'
import Measure from './Measure.jsx'
import ProjectList from './ProjectList.jsx'
import RegionEdit from './RegionEdit.jsx'
import SharePage from './SharePage.jsx'
import usePanZoom from './usePanZoom.js'
// Three.js büyük: yalnızca 3D/Eşya yerleştir sekmesi açılınca yüklenir
const Viewer3D = lazy(() => import('./Viewer3D.jsx'))
const PanoViewer = lazy(() => import('./PanoViewer.jsx'))

const NONE = [] // boş eşya listesi: her çizimde yeni dizi olmasın
const MAX_BYTES = 10 * 1024 * 1024
// PDF ve DXF backend'de PNG'ye çevrilir (DXF'te ölçek de gelir); DWG kapalı biçim, DXF olarak kaydedilmeli
const ACCEPT_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.dxf']
const POLL_MS = 1000
const DISCLAIMER = 'Temsili görseldir · yapay zekâ ile üretilmiştir'
const MAX_NOTE = 300
const SAVE_DELAY = 600 // ms: düzenleme bitince projeyi kaydet

const Icon = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d.map((p) => <path key={p} d={p} />)}
  </svg>
)
const UPLOAD = ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12']
const SPARK = ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z']
const EXTERNAL = ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5']
const DOWNLOAD = ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3']
const SHARE = ['M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7', 'M16 6l-4-4-4 4', 'M12 2v13']

function saveBlob(blob, filename) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

// Render'ın sağ altına firma/proje adı yazıp JPG olarak indirir
async function downloadWithWatermark(src, text, filename) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  // decode() arka plan sekmelerinde takılabiliyor, onload her yerde çalışıyor
  await new Promise((ok, fail) => {
    img.onload = ok
    img.onerror = fail
    img.src = src
  })
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const small = Math.max(11, Math.round(canvas.width / 90))
  ctx.font = `500 ${small}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  const dw = ctx.measureText(DISCLAIMER).width + small * 1.6
  ctx.fillStyle = 'rgb(0 0 0 / 50%)'
  ctx.fillRect(small, canvas.height - small * 3, dw, small * 2)
  ctx.fillStyle = '#fff'
  ctx.fillText(DISCLAIMER, small * 1.8, canvas.height - small * 2)
  if (text) {
    const size = Math.max(14, Math.round(canvas.width / 45))
    ctx.font = `600 ${size}px Inter, system-ui, sans-serif`
    const pad = size * 0.8
    const w = ctx.measureText(text).width + pad * 2
    const h = size + pad * 1.4
    ctx.fillStyle = 'rgb(0 0 0 / 55%)'
    ctx.fillRect(canvas.width - w - pad, canvas.height - h - pad, w, h)
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width - w, canvas.height - pad - h / 2)
  }
  const blob = await new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('boş'))), 'image/jpeg', 0.92))
  saveBlob(blob, filename)
}

// Yeni analizde oda kimlikleri değişebilir; adı, merkezi en yakın eski odaya taşır
function carryNames(oldRooms, newRooms, names) {
  if (!oldRooms) return names
  const out = {}
  for (const r of newRooms) {
    let best = null
    let bestD = 0.08
    for (const o of oldRooms) {
      const d = Math.hypot(o.center[0] - r.center[0], o.center[1] - r.center[1])
      if (names[o.id] && d < bestD) [best, bestD] = [o, d]
    }
    if (best) out[r.id] = names[best.id]
  }
  return out
}

function Options({ label, name, items, value, onChange }) {
  return (
    <fieldset className="group">
      <legend className="label">{label}</legend>
      <div className="styles">
        {items.map((s) => (
          <label key={s.id} className="option">
            <input type="radio" name={name} value={s.id} checked={value === s.id} onChange={() => onChange(s.id)} />
            <span>{s.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const EMPTY_STATE = { scale: null, segments: null, names: {}, furniture: [], watermark: '' }

export default function App() {
  const params = new URLSearchParams(location.search)
  const shareToken = params.get('share')
  if (shareToken) return <SharePage token={shareToken} />
  return <Studio initialProject={params.get('p')} />
}

function Studio({ initialProject }) {
  const [options, setOptions] = useState({ styles: [], lighting: [] })
  const [style, setStyle] = useState('')
  const [lighting, setLighting] = useState('')
  const [note, setNote] = useState('')
  const [lockSeed, setLockSeed] = useState(false)
  const [project, setProject] = useState(null)
  const [planState, setPlanStateRaw] = useState(EMPTY_STATE)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [analysis, setAnalysis] = useState(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeError, setAnalyzeError] = useState('')
  const [result, setResult] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(false)
  const [job, setJob] = useState(null) // kuyruktaki render: { position, progress, elapsed }
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [dragging, setDragging] = useState(false)
  const [tab, setTab] = useState('render')
  const [compare, setCompare] = useState(false)
  const planZoom = usePanZoom()
  const renderZoom = usePanZoom()
  const [placeType, setPlaceType] = useState(CATALOG[0].type)
  const [command, setCommand] = useState('')
  const [commandReply, setCommandReply] = useState('')
  const [furnishing, setFurnishing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [floor, setFloor] = useState(0)
  const [openTool, setOpenTool] = useState('open-door') // Duvar ve kapı sekmesindeki araç
  const [openWidths, setOpenWidths] = useState({}) // açıklık genişliği (cm), türe göre
  const saveTimer = useRef(null)
  const floorInput = useRef(null)
  const analysisRef = useRef(null)
  useEffect(() => {
    analysisRef.current = analysis
  }, [analysis])

  useEffect(() => {
    const onErr = (e) => reportError(e.error?.message ?? e.message, e.error?.stack, 'window.onerror')
    const onRej = (e) => reportError(String(e.reason?.message ?? e.reason), e.reason?.stack, 'unhandledrejection')
    window.addEventListener('error', onErr)
    window.addEventListener('unhandledrejection', onRej)
    return () => {
      window.removeEventListener('error', onErr)
      window.removeEventListener('unhandledrejection', onRej)
    }
  }, [])

  const notify = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  useEffect(() => {
    apiJson('/api/styles')
      .then((d) => {
        const styles = d.styles ?? []
        const lights = d.lighting ?? [] // eski bir backend alan göndermezse sayfa çökmesin
        setOptions({ styles, lighting: lights })
        setStyle((s) => s || styles[0]?.id || '')
        setLighting((l) => l || lights[0]?.id || '')
      })
      .catch(() => setError('Sunucuya ulaşılamıyor. Backend çalışıyor mu? (uvicorn)'))
  }, [])

  // eski önizleme URL'sini bellekten bırak
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  const analyze = useCallback(async (state, f = file) => {
    if (!f) return
    setAnalyzing(true)
    setAnalyzeError('')
    try {
      const d = await apiJson('/api/analyze', { form: planForm(f, state) })
      setPlanStateRaw((s) => ({ ...s, names: carryNames(analysisRef.current?.rooms, d.rooms, s.names ?? {}) }))
      setAnalysis(d)
    } catch (e) {
      setAnalyzeError(e.message)
    } finally {
      setAnalyzing(false)
    }
  }, [file])

  // durum değişince projeyi (gecikmeli) kaydet; sayfa yenilenince kaldığı yerden devam
  const setPlanState = useCallback((next) => {
    setPlanStateRaw(next)
    if (!project) return
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      api(`/api/projects/${project.id}`, { method: 'PUT', json: { state: next } }).catch((e) => setError(`Kaydedilemedi: ${e.message}`))
    }, SAVE_DELAY)
  }, [project])

  function openProject(p, f) {
    setProject(p)
    setFile(f)
    setPreview(URL.createObjectURL(f))
    const state = { ...EMPTY_STATE, ...p.state }
    setPlanStateRaw(state)
    setHistory(p.renders)
    setResult(p.renders[0] ?? null)
    setAnalysis(null)
    window.history.replaceState(null, '', `?p=${p.id}`)
    analyze(state, f)
  }

  // ?p=<kimlik> ile açılırsa projeyi geri yükle
  useEffect(() => {
    if (!initialProject) return
    ;(async () => {
      try {
        const p = await apiJson(`/api/projects/${encodeURIComponent(initialProject)}`)
        openProject(p, await blobToFile(fileUrl(p.plan_url), p.name))
      } catch (e) {
        setError(`Proje açılamadı: ${e.message}`)
        window.history.replaceState(null, '', location.pathname)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // buildingOf: verilirse bu projenin binasına yeni kat olarak eklenir
  async function pick(f, buildingOf) {
    if (!f) return
    if (!ACCEPT_EXT.some((x) => f.name.toLowerCase().endsWith(x))) return setError('Plan PNG, JPG, WEBP, PDF ya da DXF olmalı. DWG için AutoCAD\'de "Farklı kaydet → DXF".')
    if (f.size > MAX_BYTES) return setError("Dosya 10 MB'tan büyük.")
    setError('')
    setLockSeed(false)
    try {
      const form = new FormData()
      form.append('file', f)
      if (buildingOf) form.append('building_of', buildingOf)
      const p = await apiJson('/api/projects', { form })
      // PDF/DXF backend'de PNG'ye çevrildi: önizleme ve analiz o görselle yapılır
      openProject(p, await blobToFile(fileUrl(p.plan_url), p.name))
      if (p.state.scale?.from_dxf) notify('DXF ölçüsü otomatik alındı, ayrıca ölçek girmenize gerek yok.')
    } catch (e) {
      setError(e.message)
    }
  }

  // kuyruktaki işi saniyede bir sorar (sıradaki yer, ilerleme, geçen süre); bitince sonucu döndürür
  async function waitJob(s) {
    const jid = s.job_id
    while (s.status === 'queued' || s.status === 'running') {
      setJob(s)
      await new Promise((ok) => setTimeout(ok, POLL_MS))
      s = await apiJson(`/api/render/jobs/${jid}`)
    }
    if (s.status === 'error') throw new Error(s.error)
    return s.result
  }

  // Bölge düzenle: boyanan yer yeniden çizilir, sonuç yeni render olarak geçmişe eklenir
  async function applyEdit(mask, prompt, text) {
    setLoading(true)
    setError('')
    try {
      const blob = await (await fetch(fileUrl(result.image_url))).blob()
      const form = new FormData()
      form.append('file', new File([blob], 'render.jpg', { type: blob.type || 'image/jpeg' }))
      form.append('mask', mask, 'mask.png')
      form.append('prompt', prompt)
      const d = await waitJob(await apiJson('/api/inpaint/jobs', { form }))
      const meta = { ...result, edit: text, model: d.model, seed: d.seed }
      ;['id', 'image_url', 'created_at', 'fidelity', 'upscaled'].forEach((k) => delete meta[k])
      const rec = await apiJson(`/api/projects/${project.id}/renders`, { json: { image: d.image_url, meta } })
      setResult(rec)
      setHistory((h) => [rec, ...h])
      setEditing(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
      setJob(null)
    }
  }

  // relight: render üzerindeki ışık düğmeleri; view: 3D'den "Bu açıdan render al"
  // style/light/state: komut kutusu yeni değerleri state'e yazılmadan gönderir
  // room: oda oda render'da { label: 'Salon', en: 'living room' }
  async function render({ relight, view, room, style: st = style, light = lighting, state = planState } = {}) {
    if (relight) setLighting(relight)
    setLoading(true)
    setError('')
    const base = relight ? result : null
    const seed = relight || (lockSeed && result) ? result?.seed : undefined
    const form = planForm(file, state, {
      style: base?.style ?? st,
      lighting: relight ?? light,
      // bahçe/duvar rengi komutları prompt'a İngilizce eklenir (backend sınırı 300 karakter)
      note: [room?.en, base ? base.note : note, promptExtras(state, room?.en)].filter(Boolean).join(', ').slice(0, MAX_NOTE),
      seed,
    })
    if (view) form.append('view', view, 'view.png')
    try {
      // kuyruğa al, saniyede bir durumu sor: sıradaki yer, ilerleme, geçen süre
      const d = await waitJob(await apiJson('/api/render/jobs', { form }))
      const meta = { ...d, note: base ? base.note : note, ...(room ? { room: room.label } : {}) }
      delete meta.image_url
      const rec = await apiJson(`/api/projects/${project.id}/renders`, { json: { image: d.image_url, meta } })
      setResult(rec)
      setHistory((h) => [rec, ...h])
      if (view) setTab('render')
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      setLoading(false)
      setJob(null)
    }
    return true
  }

  // 3D'den gelen oda görüntüleri sırayla render edilir (ekran kartı tek iş yapar)
  async function renderRooms(shots) {
    notify(`${shots.length} oda sıraya alındı, her biri bitince geçmişe eklenir.`)
    setTab('render')
    for (const [i, s] of shots.entries()) {
      setCommandReply(`Oda oda render: ${i + 1}/${shots.length} · ${s.room.label}`)
      if (!(await render({ view: s.blob, room: s.room }))) break
    }
    setCommandReply('')
  }

  // 360° tur: panoramalar aynı tur kimliğiyle render geçmişine kaydedilir; ilk oda açılır
  async function savePanos(shots, ppm) {
    const tour = Date.now().toString(36)
    const saved = []
    try {
      for (const sh of shots) {
        const meta = { pano: true, tour, room: sh.room, pos: sh.pos, ppm, style, lighting, seed: 0, control: 'pano' }
        saved.push(await apiJson(`/api/projects/${project.id}/renders`, { json: { image: sh.image, meta } }))
      }
    } catch (e) {
      setError(e.message)
    }
    if (!saved.length) return
    setHistory((h) => [...saved.slice().reverse(), ...h])
    setResult(saved[0])
    setEditing(false)
    setCompare(false)
    setTab('render')
    notify(`360° tur hazır: ${saved.length} oda. Mor noktalara tıklayarak odalar arasında gezin.`)
  }

  // Tek tıkla döşe: plandaki oda yazıları okunur (kullanıcının verdiği adlar korunur), her oda türüne göre döşenir
  async function autoFurnish() {
    setError('')
    setFurnishing(true)
    try {
      const d = await apiJson('/api/labels', { form: planForm(file, planState) })
      const names = { ...d.names, ...Object.fromEntries(Object.entries(planState.names ?? {}).filter(([, v]) => v?.trim())) }
      const r = runCommand('bütün evi döşe', { analysis, names, furniture: floorItems(activeFloor), state: planState })
      setPlanState({ ...planState, names, ...toFloor(r.patch) })
      const read = Object.keys(d.names).length
      setCommandReply(`${read ? `Plandan ${read} oda adı okundu. ` : ''}${r.reply}`)
      setTab('furnish')
    } catch (e) {
      setError(e.message)
    } finally {
      setFurnishing(false)
    }
  }

  async function upscale() {
    setLoading(true)
    setError('')
    try {
      const blob = await (await fetch(fileUrl(result.image_url))).blob()
      const form = new FormData()
      form.append('file', new File([blob], 'render.jpg', { type: blob.type || 'image/jpeg' }))
      form.append('factor', '2')
      const d = await apiJson('/api/upscale', { form })
      const meta = { ...result, upscaled: `${d.width}×${d.height} (${d.method})` }
      ;['id', 'image_url', 'created_at'].forEach((k) => delete meta[k])
      const rec = await apiJson(`/api/projects/${project.id}/renders`, { json: { image: d.image_url, meta } })
      setResult(rec)
      setHistory((h) => [rec, ...h])
      notify(`Büyütüldü: ${d.width}×${d.height}`)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function removeRender(rec) {
    try {
      await api(`/api/projects/${project.id}/renders/${rec.id}`, { method: 'DELETE' })
      setHistory((h) => h.filter((x) => x.id !== rec.id))
      if (result?.id === rec.id) setResult(null)
    } catch (e) {
      setError(e.message)
    }
  }

  async function download() {
    try {
      await downloadWithWatermark(fileUrl(result.image_url), planState.watermark?.trim(), `planvizyon-${result.style}-${result.lighting}-${result.seed}.jpg`)
    } catch {
      setError('Görsel indirilemedi. "Aç" bağlantısından sağ tıklayıp kaydedebilirsiniz.')
    }
  }

  async function downloadDxf() {
    try {
      const r = await api('/api/export/dxf', { form: planForm(file, planState, { names: JSON.stringify(planState.names ?? {}) }) })
      saveBlob(await r.blob(), `${project?.name || 'plan'}.dxf`)
      notify(r.headers.get('X-Scale-Estimated') ? 'DXF indirildi. Ölçek girilmediği için ölçüler tahmini (duvar 20 cm).' : 'DXF indirildi (birim: cm).')
    } catch (e) {
      setError(e.message)
    }
  }

  async function share() {
    const url = `${location.origin}${location.pathname}?share=${project.share_token}`
    try {
      await navigator.clipboard.writeText(url)
      notify('Paylaşım bağlantısı kopyalandı.')
    } catch {
      window.prompt('Paylaşım bağlantısı:', url)
    }
  }

  const label = (list, id) => options[list].find((s) => s.id === id)?.label ?? id
  const describe = (r) => r.pano ? `360° · ${r.room}` : `${r.room ? `${r.room} · ` : ''}${label('styles', r.style)} · ${label('lighting', r.lighting)}`
  const jobText = job ? (job.position ? `Sırada ${job.position}. · ` : '') + (job.status === 'running' ? `%${Math.round(job.progress * 100)} · ` : '') + `${Math.round(job.elapsed)} sn` : ''
  const status = loading ? `Render hazırlanıyor… ${jobText}` : analyzing ? 'Plan analiz ediliyor…' : result ? 'Hazır' : file ? 'Render bekleniyor' : 'Plan bekleniyor'
  const segments = planState.segments ?? analysis?.segments ?? []
  // Dubleks/tripleks: her katın kendi eşyası (zemin: furniture, üst katlar: floor_furniture[k]); plan aynı
  const activeFloor = Math.min(floor, planState.extra_floors ?? 0)
  const floorItems = (k) => (k ? planState.floor_furniture?.[k] ?? NONE : planState.furniture ?? NONE)
  // komut/döşeme yaması "furniture" diye gelir: üst kat seçiliyse o katın listesine yazılır
  const toFloor = (patch) => {
    if (!('furniture' in patch) || !activeFloor) return patch
    const { furniture, ...rest } = patch
    return { ...rest, floor_furniture: { ...planState.floor_furniture, [activeFloor]: furniture } }
  }
  const setFurniture = (items) => setPlanState({ ...planState, ...toFloor({ furniture: items }) })

  // 3D görünüm: 3D ve Özelleştir sekmelerinde aynı ayarlarla (biri açıkken diğeri kapalı)
  const viewer3d = (
    <Suspense fallback={<div className="stage-empty"><p>3D yükleniyor…</p></div>}>
    <Viewer3D
      analysis={analysis}
      segments={segments}
      furniture={floorItems(activeFloor)}
      activeFloor={activeFloor}
      onLevel={setFloor}
      floorEdits={planState.floor_edits}
      frameColor={planState.frame_color}
      groundFurniture={planState.furniture}
      floorFurniture={planState.floor_furniture}
      lighting={lighting}
      setLighting={setLighting}
      lightingOptions={options.lighting}
      onRenderView={(blob) => render({ view: blob })}
      onRenderRooms={renderRooms}
      onPanos={savePanos}
      roomNames={planState.names}
      materialStyle={style}
      materials={planState.materials}
      sun={planState.sun}
      setSun={(v) => setPlanState({ ...planState, sun: v })}
      wallHeight={planState.wall_height_cm ?? 270}
      roof={planState.roof}
      roofColor={planState.roof_color}
      wallColor={planState.wall_color}
      garden={planState.garden}
      extraFloors={planState.extra_floors}
      elevator={planState.elevator}
      setWallHeight={(cm) => setPlanState({ ...planState, wall_height_cm: cm })}
      floors={project?.floors}
      projectId={project?.id}
    />
    </Suspense>
  )

  // Eşya yerleştir ve Duvar ve kapı sekmelerindeki düzenlenebilir 3D (tepeden açılır); type: eşya türü ya da açıklık aracı
  const editorViewer = (type) => (
    <Suspense fallback={<div className="stage-empty"><p>3D yükleniyor…</p></div>}>
    <Viewer3D
      analysis={analysis}
      segments={segments}
      furniture={floorItems(activeFloor)}
      activeFloor={activeFloor}
      onLevel={setFloor}
      floorEdits={planState.floor_edits}
      groundFurniture={planState.furniture}
      floorFurniture={planState.floor_furniture}
      setFurniture={setFurniture}
      placeType={type}
      lighting={lighting}
      setLighting={setLighting}
      lightingOptions={options.lighting}
      onRenderView={(blob) => render({ view: blob })}
      onOpening={editOpening}
      initialMode="top"
      materialStyle={style}
      materials={planState.materials}
      wallColor={planState.wall_color}
      frameColor={planState.frame_color}
      garden={planState.garden}
      extraFloors={planState.extra_floors}
      elevator={planState.elevator}
      wallHeight={planState.wall_height_cm ?? 270}
    />
    </Suspense>
  )
  const floorPicker = (
    (planState.extra_floors ?? 0) > 0 && (
      <div className="group">
        <span className="hint">Düzenlenen kat</span>
        <div className="segmented seg-wrap" role="group" aria-label="Düzenlenen kat">
          {[0, 1, 2].filter((k) => k <= planState.extra_floors).map((k) => (
            <button key={k} type="button" aria-pressed={activeFloor === k} onClick={() => setFloor(k)}>{k ? `${k}. kat` : 'Zemin'}</button>
          ))}
        </div>
        {activeFloor > 0 && <p className="foot">Üst kat zeminle aynı planda; Tepeden ya da Yürü görünümünde bu katın eşyaları ve kapı/pencereleri gösterilir, Yörünge'de tüm katlar kendi yüksekliğinde.</p>}
      </div>
    )
  )

  // Kapı/pencere/cam düzenleme (seçili kata özel, yalnızca 3D'de; planın kendisi Ölçü sekmesinde düzenlenir)
  function editOpening(e) {
    const all = planState.floor_edits ?? {}
    const cur = all[activeFloor] ?? {}
    const k = analysis.scale_px_per_cm
    if (e.add) {
      // açılabilir mi? (tıklanan yerde düz duvar var mı) — yoksa sessizce kaybolmasın, söyle
      const tol = Math.max(10, (analysis.wall_thickness_px || 8) * 1.5)
      const lay = floorLayout(segments, analysis.openings, cur, tol)
      if (!cutWall(lay.segments, [e.x, e.y], [e.x, e.y], tol, (openWidths[e.kind] ?? e.w) * k)) {
        return notify('Burada açıklık açılamadı: düz bir duvarın üstüne tıklayın (eğik duvara ve duvardan uzun açıklığa açılamaz).')
      }
    }
    const next = e.add
      ? { ...cur, cuts: [...(cur.cuts ?? []), { x: Math.round(e.x), y: Math.round(e.y), w: Math.round((openWidths[e.kind] ?? e.w) * k), kind: e.kind }] }
      : { ...cur, kinds: [...(cur.kinds ?? []), { x: e.x, y: e.y, kind: e.kind }] }
    setPlanState({ ...planState, floor_edits: { ...all, [activeFloor]: next } })
    notify(e.add ? `${OPEN_LABEL[e.kind][0].toLocaleUpperCase('tr')}${OPEN_LABEL[e.kind].slice(1)} açıldı (${activeFloor ? `${activeFloor}. kat` : 'zemin kat'}).` : `Açıklık artık ${OPEN_LABEL[e.kind]}.`)
  }
  const clearOpenings = () => setPlanState({ ...planState, floor_edits: { ...planState.floor_edits, [activeFloor]: {} } })

  function sendCommand(e) {
    e.preventDefault()
    if (!command.trim()) return
    const r = runCommand(command, { analysis, names: planState.names, furniture: floorItems(activeFloor), state: planState })
    r.patch = toFloor(r.patch)
    if (r.style) setStyle(r.style)
    if (r.lighting) setLighting(r.lighting)
    const next = { ...planState, ...r.patch }
    if (Object.keys(r.patch).length) setPlanState(next)
    if (r.tab) setTab(r.tab)
    if (r.floor) floorInput.current?.click() // Enter basışı kullanıcı hareketi sayılır, dosya penceresi açılır
    setCommandReply(r.reply)
    setCommand('')
    if (r.render && file && project && !loading) render({ style: r.style ?? style, light: r.lighting ?? lighting, state: next })
  }

  return (
    <div className="studio">
      <aside className="sidebar" aria-label="Ayarlar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          PlanVizyon
          {project && <a className="link brand-link" href={location.pathname}>Projelerim</a>}
        </div>

        {project && (
          <input
            className="field project-name"
            aria-label="Proje adı"
            value={project.name}
            maxLength={80}
            onChange={(e) => setProject({ ...project, name: e.target.value })}
            onBlur={(e) => e.target.value.trim() && api(`/api/projects/${project.id}`, { method: 'PUT', json: { name: e.target.value } }).catch(() => {})}
          />
        )}

        <section className="group">
          <h2 className="label">Kat planı</h2>
          <label
            className={`drop${dragging ? ' is-drag' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files[0]) }}
          >
            <input type="file" accept={ACCEPT_EXT.join(',')} onChange={(e) => pick(e.target.files[0])} />
            {preview ? <img className="thumb" src={preview} alt="" /> : <Icon d={UPLOAD} size={22} />}
            <span className="drop-title">{file ? file.name : 'Plan yükle'}</span>
            <span className="hint">{file ? 'Yeni proje için tıklayın' : 'Sürükleyin ya da seçin · PNG, JPG, WEBP, PDF, DXF'}</span>
          </label>
        </section>

        {project && (
          <form className="group" onSubmit={sendCommand}>
            <label className="label" htmlFor="command">Yapay zekâya söyle</label>
            <input id="command" className="field" maxLength={200} placeholder='Örn. "çatı ekle", "salonu döşe", "stili skandinav yap"' value={command} onChange={(e) => setCommand(e.target.value)} />
            {commandReply && <p className="hint" role="status">{commandReply}</p>}
            <button type="button" className="ghost" onClick={autoFurnish} disabled={!analysis?.rooms?.length || furnishing}>
              {furnishing ? 'Oda yazıları okunuyor…' : 'Tek tıkla döşe'}
            </button>
          </form>
        )}

        <Options label="Stil" name="style" items={options.styles} value={style} onChange={setStyle} />
        <Options label="Işık" name="lighting" items={options.lighting} value={lighting} onChange={setLighting} />

        <section className="group">
          <label className="label" htmlFor="note">Ek istek <span className="count">{note.length}/{MAX_NOTE}</span></label>
          <textarea id="note" className="field" rows={3} maxLength={MAX_NOTE} placeholder="Örn. ahşap mutfak dolapları, mermer banyo" value={note} onChange={(e) => setNote(e.target.value)} />
        </section>

        <section className="group">
          <h2 className="label">Varyasyon</h2>
          <label className={`toggle${result ? '' : ' is-disabled'}`}>
            <input type="checkbox" checked={lockSeed} disabled={!result} onChange={(e) => setLockSeed(e.target.checked)} />
            <span>
              Son sonucun tohumunu sabitle
              <small>{result ? `#${result.seed} · aynı kompozisyon, yalnızca seçtiğin ayarlar değişir` : 'Önce bir render alın'}</small>
            </span>
          </label>
        </section>

        <section className="group">
          <label className="label" htmlFor="watermark">Filigran</label>
          <input id="watermark" className="field" maxLength={60} placeholder="Firma ya da proje adı (isteğe bağlı)" value={planState.watermark ?? ''} onChange={(e) => setPlanState({ ...planState, watermark: e.target.value })} />
        </section>

        {error && <div className="alert" role="alert">{error}</div>}

        <button className="cta" onClick={() => render()} disabled={!file || !style || loading || !project}>
          {loading ? <span className="spinner" aria-hidden="true" /> : <Icon d={SPARK} />}
          {loading ? 'Render alınıyor…' : 'Render al'}
        </button>
        <p className="foot">Render 30–60 sn sürebilir.</p>
      </aside>

      <main className="canvas">
        <header className="toolbar">
          <span className="status"><span className={`dot${loading || analyzing ? ' is-busy' : result ? ' is-ok' : ''}`} />{status}</span>
          {project && (
            <span className="toolbar-right">
              {project.floors?.length > 1 && (
                <select className="field field-sm floor-select" aria-label="Kat" value={project.id} onChange={(e) => (location.search = `?p=${e.target.value}`)}>
                  {project.floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              )}
              <label className="link">
                + Kat ekle
                <input ref={floorInput} type="file" hidden accept={ACCEPT_EXT.join(',')} onChange={(e) => pick(e.target.files[0], project.id)} />
              </label>
              {analysis && <button className="link" onClick={downloadDxf}><Icon d={DOWNLOAD} size={15} /> DXF</button>}
              <button className="link" onClick={share}><Icon d={SHARE} size={15} /> Paylaş</button>
            </span>
          )}
        </header>
        <p className="sr-only" aria-live="polite">{toast || status}</p>
        {toast && <div className="toast" role="status">{toast}</div>}

        {preview && (
          <div className="tabs" role="tablist" aria-label="Görünüm">
            {[['render', 'Render'], ['measure', 'Ölçü'], ['3d', '3D'], ['custom', 'Özelleştir'], ['structure', 'Duvar ve kapı'], ['furnish', 'Eşya yerleştir']].map(([id, text]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{text}</button>
            ))}
          </div>
        )}

        {!preview ? (
          initialProject ? <div className="stage-empty"><p>Proje açılıyor…</p></div> : <ProjectList onError={setError} />
        ) : (
          <>
            {/* sekmeler gizlenir, kaldırılmaz: düzenleme durumu ve 3D sahne kaybolmasın */}
            <div className="tab-panel" hidden={tab !== 'measure'}>
              <Measure key={project?.id} analysis={analysis} state={planState} setState={setPlanState} analyze={analyze} busy={analyzing} error={analyzeError} />
            </div>
            {tab === '3d' && viewer3d}
            {tab === 'custom' && (
              <div className="furnish furnish-wide">
                <aside className="catalog" aria-label="Özelleştir">
                  <Customize state={planState} setState={setPlanState} />
                </aside>
                {viewer3d}
              </div>
            )}
            {tab === 'structure' && (
              <div className="furnish furnish-wide">
                <aside className="catalog" aria-label="Duvar ve kapı">
                  <Structure
                    state={planState}
                    setState={setPlanState}
                    floorPicker={floorPicker}
                    tool={openTool}
                    setTool={setOpenTool}
                    widths={openWidths}
                    setWidths={setOpenWidths}
                    hasEdits={Boolean(planState.floor_edits?.[activeFloor]?.cuts?.length || planState.floor_edits?.[activeFloor]?.kinds?.length)}
                    onReset={clearOpenings}
                    onGoMeasure={() => setTab('measure')}
                  />
                </aside>
                {editorViewer(openTool)}
              </div>
            )}
            {tab === 'furnish' && (
              <div className="furnish">
                <aside className="catalog" aria-label="Eşya kataloğu">
                  <h2 className="label">Eşya ekle</h2>
                  {floorPicker}
                  <p className="foot">Seçip plana tıklayın. Ölçüler gerçek boyuttadır; seçili eşyayı + / − ile büyütüp küçültebilirsiniz.</p>
                  {analysis?.scale_estimated && (
                    // eşyalar gerçek ölçüde, plan ölçeği tahminse odalar yanlış boyda olur ve eşya büyük/küçük görünür
                    <p className="alert">Plan ölçeği tahmini, eşyalar odaya göre büyük ya da küçük görünebilir. Ölçü sekmesinde bilinen bir uzunluk (ör. bir duvar) girin.</p>
                  )}
                  <ul>
                    {CATALOG.map((c) => (
                      <li key={c.type}>
                        <button aria-pressed={placeType === c.type} onClick={() => setPlaceType(c.type)}>
                          <span className="swatch" style={{ background: c.color }} />
                          <span>{c.label}</span>
                          <small>{c.w}×{c.d}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="foot">{floorItems(activeFloor).length} eşya yerleştirildi{activeFloor ? ` (${activeFloor}. kat)` : ''}.</p>
                  {floorItems(activeFloor).length > 0 && <button className="ghost" onClick={() => setFurniture([])}>Tümünü kaldır</button>}
                </aside>
                {editorViewer(placeType)}
              </div>
            )}
            <div className="stage" hidden={tab !== 'render'}>
              {result?.pano ? (
                <figure className="view view-wide">
                  <figcaption className="view-head">360° tur · {result.room}</figcaption>
                  <Suspense fallback={<div className="stage-empty"><p>Yükleniyor…</p></div>}>
                    <PanoViewer key={result.id} src={fileUrl(result.image_url)} pos={result.pos} ppm={result.ppm} others={history.filter((h) => h.pano && h.tour === result.tour && h.id !== result.id)} onGo={setResult} />
                  </Suspense>
                </figure>
              ) : editing && result ? (
                <figure className="view view-wide">
                  <figcaption className="view-head">Bölge düzenle · düzenlenecek yeri boyayın, ne olacağını yazın</figcaption>
                  <RegionEdit src={fileUrl(result.image_url)} busy={loading} onApply={applyEdit} onCancel={() => setEditing(false)} />
                  {loading && <p className="hint" role="status">Düzenleniyor… {jobText}</p>}
                </figure>
              ) : compare && result && result.control !== 'view' ? (
                <figure className="view view-wide">
                  <figcaption className="view-head">Karşılaştır <button className="link" onClick={() => setCompare(false)}>Yan yana</button></figcaption>
                  <BeforeAfter before={preview} after={fileUrl(result.image_url)} label={`Render – ${describe(result)}`} />
                </figure>
              ) : (
                <>
                  <figure className="view">
                    <figcaption>Plan</figcaption>
                    <div className="frame" ref={planZoom[0]}><img ref={planZoom[1]} src={preview} alt="Yüklenen kat planı" /></div>
                  </figure>
                  <figure className="view">
                    <figcaption className="view-head">
                      Render
                      {result && (
                        <span className="segmented" role="group" aria-label="Işığı değiştir">
                          {options.lighting.map((l) => (
                            <button key={l.id} aria-pressed={result.lighting === l.id} disabled={loading || result.lighting === l.id} onClick={() => render({ relight: l.id })}>{l.label}</button>
                          ))}
                        </span>
                      )}
                    </figcaption>
                    <div className={`frame${result ? '' : ' is-empty'}`} ref={renderZoom[0]}>
                      {loading && (
                        <div className="skeleton" aria-hidden="true">
                          {job?.status === 'running' && <span className="progress" style={{ '--p': job.progress }} />}
                          <span className="progress-text">{jobText || 'Hazırlanıyor…'}</span>
                        </div>
                      )}
                      {result && <img ref={renderZoom[1]} src={fileUrl(result.image_url)} alt={`Yapay zekâ render'ı – ${describe(result)}`} />}
                      {!loading && !result && <span className="frame-hint"><Icon d={SPARK} size={26} />Render burada görünecek</span>}
                    </div>
                  </figure>
                </>
              )}
              {result && (
                <div className="render-actions">
                  <span className="render-meta">
                    {describe(result)} · #{result.seed}
                    {result.control === 'walls' && ' · duvar haritasıyla'}
                    {result.control === 'view' && ' · 3D açıdan'}
                    {result.upscaled && ` · ${result.upscaled}`}
                    {result.edit && ` · düzenlendi: "${result.edit}"`}
                    {result.fidelity != null && <span className="fidelity" title="Render, kontrol görselindeki çizgilerin ne kadarını koruyor">Sadakat %{result.fidelity.toLocaleString('tr-TR')}</span>}
                  </span>
                  <span className="inline">
                    {result.control !== 'view' && <button className="ghost" onClick={() => setCompare(!compare)}>{compare ? 'Yan yana' : 'Önce / sonra'}</button>}
                    {!result.upscaled && !result.pano && <button className="ghost" onClick={() => { setCompare(false); setEditing(!editing) }} disabled={loading}>{editing ? 'Düzenlemeyi kapat' : 'Bölge düzenle'}</button>}
                    {!result.pano && <button className="ghost" onClick={upscale} disabled={loading}>Büyüt 2×</button>}
                    <button className="ghost" onClick={download}><Icon d={DOWNLOAD} size={15} /> İndir</button>
                    <a className="ghost" href={fileUrl(result.image_url)} target="_blank" rel="noreferrer"><Icon d={EXTERNAL} size={15} /> Aç</a>
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'render' && history.length > 0 && (
          <section className="history" aria-label="Render geçmişi">
            <h2 className="label">Geçmiş · {history.length}</h2>
            <ul>
              {history.map((h) => (
                <li key={h.id} className="history-cell">
                  <button className={`history-item${h.id === result?.id ? ' is-active' : ''}`} onClick={() => setResult(h)} aria-pressed={h.id === result?.id} title={h.note || describe(h)}>
                    <img src={fileUrl(h.image_url)} alt="" />
                    <span>{describe(h)}</span>
                  </button>
                  <button className="history-del" onClick={() => removeRender(h)} aria-label={`Render'ı sil: ${describe(h)}`}>×</button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'render' && result?.model === 'mock' && (
          <p className="notice">Sahte mod: yapay zekâ henüz bağlı değil, modele gidecek {result.control === 'walls' ? 'temiz duvar haritası' : result.control === 'view' ? '3D görüntü' : 'işlenmiş plan'} gösteriliyor.</p>
        )}
      </main>
    </div>
  )
}
