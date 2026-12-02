import { Suspense, lazy, useEffect, useState } from 'react'
import { apiJson, blobToFile, fileUrl, planForm } from './api.js'
const Viewer3D = lazy(() => import('./Viewer3D.jsx'))
const PanoViewer = lazy(() => import('./PanoViewer.jsx'))

const LIGHTING = [
  { id: 'gunduz', label: 'Gündüz' },
  { id: 'gun_batimi', label: 'Gün batımı' },
  { id: 'gece', label: 'Gece' },
]

// Müşteri/alıcı için salt okunur sunum sayfası: ?share=<anahtar>. "PDF olarak kaydet" tarayıcının yazdırmasını kullanır.
export default function SharePage({ token }) {
  const [project, setProject] = useState(null)
  const [analysis, setAnalysis] = useState(null)
  const [error, setError] = useState('')
  const [lighting, setLighting] = useState('gunduz')
  const [big, setBig] = useState(0)

  useEffect(() => {
    ;(async () => {
      try {
        const p = await apiJson(`/api/share/${encodeURIComponent(token)}`)
        setProject(p)
        const file = await blobToFile(fileUrl(p.plan_url), 'plan')
        setAnalysis(await apiJson('/api/analyze', { form: planForm(file, p.state) }))
      } catch (e) {
        setError(e.message)
      }
    })()
  }, [token])

  if (error) return <div className="share"><div className="alert" role="alert">{error}</div></div>
  if (!project) return <div className="share"><p className="share-muted">Yükleniyor…</p></div>

  const names = project.state.names ?? {}
  const renders = project.renders
  const main = renders[big]
  return (
    <div className="share">
      <header className="share-head">
        <div>
          <p className="share-muted">{project.state.watermark || 'PlanVizyon'}</p>
          <h1>{project.name}</h1>
          {analysis?.total_area_m2 != null && <p className="share-area">{analysis.total_area_m2.toLocaleString('tr-TR')} m² · {analysis.rooms.length} oda</p>}
        </div>
        <button className="cta cta-sm no-print" onClick={() => window.print()}>PDF olarak kaydet</button>
      </header>

      {main && (
        <figure className="share-hero">
          {main.pano ? (
            // 360° tur: alıcı odalar arasında gezer (yazdırmada düz panorama görseli çıkar)
            <>
              <div className="no-print">
                <Suspense fallback={<p className="share-muted">Yükleniyor…</p>}>
                  <PanoViewer key={main.id} src={fileUrl(main.image_url)} pos={main.pos} ppm={main.ppm} others={renders.filter((r) => r.pano && r.tour === main.tour && r.id !== main.id)} onGo={(o) => setBig(renders.indexOf(o))} />
                </Suspense>
              </div>
              <img className="print-only" src={fileUrl(main.image_url)} alt={`360° ${main.room}`} />
            </>
          ) : (
            <img src={fileUrl(main.image_url)} alt={`Render: ${main.style ?? ''} ${main.lighting ?? ''}`} />
          )}
          {renders.length > 1 && (
            <ul className="share-thumbs no-print">
              {renders.map((r, i) => (
                <li key={r.id}>
                  <button aria-pressed={i === big} onClick={() => setBig(i)}><img src={fileUrl(r.image_url)} alt={`Render ${i + 1}`} /></button>
                </li>
              ))}
            </ul>
          )}
        </figure>
      )}

      <section className="share-grid">
        <figure className="share-plan">
          <figcaption>Kat planı</figcaption>
          <img src={fileUrl(project.plan_url)} alt="Kat planı" />
        </figure>
        {analysis && (
          <div className="share-rooms">
            <h2>Odalar</h2>
            <table>
              <tbody>
                {analysis.rooms.map((r) => (
                  <tr key={r.id}><td>{names[r.id] || `Oda ${r.id}`}</td><td>{r.area_m2 != null ? `${r.area_m2.toLocaleString('tr-TR')} m²` : '—'}</td></tr>
                ))}
              </tbody>
              {analysis.total_area_m2 != null && <tfoot><tr><td>Toplam</td><td>{analysis.total_area_m2.toLocaleString('tr-TR')} m²</td></tr></tfoot>}
            </table>
            {analysis.scale_estimated && <p className="share-muted">Alanlar ölçek girilmeden tahmin edilmiştir.</p>}
          </div>
        )}
      </section>

      {analysis?.scale_px_per_cm && (
        <section className="share-3d no-print" aria-label="3D model">
          <h2>3D model</h2>
          <Suspense fallback={<p className="share-muted">3D yükleniyor…</p>}>
          <Viewer3D
            analysis={analysis}
            segments={project.state.segments ?? analysis.segments}
            furniture={project.state.furniture ?? []}
            lighting={lighting}
            setLighting={setLighting}
            lightingOptions={LIGHTING}
            readOnly
          />
          </Suspense>
        </section>
      )}

      {renders.length > 1 && (
        <section className="print-only share-print-renders">
          {renders.slice(1).map((r) => <img key={r.id} src={fileUrl(r.image_url)} alt="" />)}
        </section>
      )}
      <p className="share-muted share-foot">Görseller yapay zekâ ile üretilmiştir; ölçüler bilgilendirme amaçlıdır.</p>
    </div>
  )
}
