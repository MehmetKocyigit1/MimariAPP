import { useRef, useState } from 'react'
import { cutWall } from './doors.js'
import usePanZoom from './usePanZoom.js'

const MAX_REF_CM = 10000
const TOOLS = [
  ['select', 'Seç / taşı', 'Duvara tıklayıp seçin; ortasından sürükleyince kayar (bağlı duvarlar uzar/kısalır), uçlarından sürükleyince uzar. Del: sil, oklar: 1 px taşı (Shift: 10). Tekerlek: yakınlaştır, orta tuşla sürükle: kaydır.'],
  ['add', 'Duvar ekle', 'Basılı tutup çekerek duvar çizin; uçlar yakındaki duvarlara yapışır.'],
  ['opening', 'Kapı/pencere', 'Bir açıklığa tıklayınca kapı ↔ pencere değişir. Bir duvar boyunca sürükleyince duvarda yeni açıklık açılır.'],
  ['scale', 'Ölçek', 'Uzunluğunu bildiğiniz bir duvarın iki ucuna tıklayın ve cm girin.'],
]

const isH = (s) => Math.abs(s[3] - s[1]) <= Math.abs(s[2] - s[0])
const len = (s) => Math.hypot(s[2] - s[0], s[3] - s[1])
const round1 = (v) => Math.round(v * 10) / 10

// Bir ucu yakındaki duvar çizgisine/ucuna yapıştırır (yalnızca duvar ekseni boyunca)
function snapAlong(seg, end, segments, skip, tol) {
  const h = isH(seg)
  const ax = h ? 0 : 1 // değişen eksen
  const p = end === 0 ? [seg[0], seg[1]] : [seg[2], seg[3]]
  let best = null
  segments.forEach((o, i) => {
    if (i === skip) return
    const cands = isH(o) === h ? [o[ax], o[ax + 2]] : [o[ax]] // dik duvarın ekseni ya da paralel duvarın uçları
    for (const c of cands) {
      const d = Math.abs(c - p[ax])
      if (d <= tol && (!best || d < best.d)) best = { d, c }
    }
  })
  if (!best) return seg
  const out = [...seg]
  out[end === 0 ? ax : ax + 2] = round1(best.c)
  return out
}

export default function Measure({ analysis, state, setState, analyze, busy, error }) {
  const [tool, setTool] = useState('select')
  const [sel, setSel] = useState(null)
  const [draft, setDraft] = useState(null) // sürüklenen ya da çizilen duvarlar (geçici)
  const [refPts, setRefPts] = useState(state.scale?.pts ?? [])
  const [refCm, setRefCm] = useState(state.scale ? String(state.scale.cm) : '')
  const [showWalls, setShowWalls] = useState(false)
  const [undo, setUndo] = useState([])
  const drag = useRef(null)
  const svgRef = useRef(null)
  const [zoomView, zoomInner] = usePanZoom()
  const [cut, setCut] = useState(null) // duvarda açılacak açıklığın önizlemesi

  if (!analysis) {
    return (
      <div className="measure">
        <div className="measure-bar"><span className="inline">{busy ? 'Plan analiz ediliyor…' : 'Analiz bekleniyor'}</span></div>
        {error && <div className="alert" role="alert">{error}</div>}
      </div>
    )
  }

  const { width: W, height: H } = analysis
  const segments = draft ?? state.segments ?? analysis.segments
  const scale = analysis.scale_px_per_cm
  const t0 = analysis.wall_thickness_px || 8
  const tol = Math.max(6, t0 * 1.5)
  const cm = (px) => (scale ? Math.round(px / scale) : null)

  function commit(next) {
    setUndo((u) => [...u.slice(-49), state.segments ?? analysis.segments])
    const nextState = { ...state, segments: next }
    setState(nextState)
    analyze(nextState)
  }

  function pointer(e) {
    const svg = svgRef.current
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const p = pt.matrixTransform(svg.getScreenCTM().inverse())
    return [Math.min(W, Math.max(0, p.x)), Math.min(H, Math.max(0, p.y))]
  }

  function startMove(e, i) {
    if (tool !== 'select') return
    e.stopPropagation()
    setSel(i)
    const s = segments[i]
    const h = isH(s)
    const ax = h ? 1 : 0 // duvar bu eksende kayar
    const lo = Math.min(h ? s[0] : s[1], h ? s[2] : s[3]) - tol
    const hi = Math.max(h ? s[0] : s[1], h ? s[2] : s[3]) + tol
    // bu duvara bağlı dik duvarların uçları da onunla gelsin
    const attached = []
    segments.forEach((o, j) => {
      if (j === i || isH(o) === h) return
      for (const end of [0, 1]) {
        const q = end === 0 ? [o[0], o[1]] : [o[2], o[3]]
        const along = h ? q[0] : q[1]
        if (Math.abs(q[ax] - s[ax]) <= tol && along >= lo && along <= hi) attached.push([j, end])
      }
    })
    drag.current = { kind: 'move', i, ax, start: pointer(e), orig: segments.map((x) => [...x]), attached }
    e.currentTarget.ownerSVGElement?.setPointerCapture?.(e.pointerId)
  }

  function startEnd(e, i, end) {
    e.stopPropagation()
    drag.current = { kind: 'end', i, end, orig: segments.map((x) => [...x]) }
  }

  // Kapı ↔ pencere: açıklığın orta noktasına kullanıcı düzeltmesi yazılır (yeniden analizde de korunur)
  function toggleOpening(o) {
    const mx = (o.seg[0] + o.seg[2]) / 2
    const my = (o.seg[1] + o.seg[3]) / 2
    const kinds = (state.opening_kinds ?? []).filter((k) => Math.hypot(k.x - mx, k.y - my) > tol * 2)
    const nextState = { ...state, opening_kinds: [...kinds, { x: round1(mx), y: round1(my), kind: o.kind === 'door' ? 'window' : 'door' }] }
    setState(nextState)
    analyze(nextState)
  }

  // Duvar boyunca sürüklenen aralığı duvardan keser: iki parça kalır, arası açıklık olarak bulunur
  function cutOpening(a, b) {
    const res = cutWall(segments, a, b, tol)
    if (res) commit(res.segments)
  }

  function onDown(e) {
    const p = pointer(e)
    if (tool === 'opening') {
      drag.current = { kind: 'cut', start: p, orig: segments }
      return
    }
    if (tool === 'scale') {
      setRefPts((ps) => (ps.length >= 2 ? [[p[0] / W, p[1] / H]] : [...ps, [p[0] / W, p[1] / H]]))
      return
    }
    if (tool === 'add') {
      drag.current = { kind: 'add', start: p, orig: segments.map((x) => [...x]) }
      return
    }
    setSel(null)
  }

  function onMove(e) {
    const d = drag.current
    if (!d) return
    const p = pointer(e)
    const next = d.orig.map((x) => [...x])
    if (d.kind === 'move') {
      const delta = round1(p[d.ax] - d.start[d.ax])
      next[d.i][d.ax] = round1(d.orig[d.i][d.ax] + delta)
      next[d.i][d.ax + 2] = round1(d.orig[d.i][d.ax + 2] + delta)
      for (const [j, end] of d.attached) next[j][end === 0 ? d.ax : d.ax + 2] = next[d.i][d.ax]
    } else if (d.kind === 'end') {
      const s = next[d.i]
      const ax = isH(s) ? 0 : 1
      s[d.end === 0 ? ax : ax + 2] = round1(p[ax])
      next[d.i] = snapAlong(s, d.end, next, d.i, tol)
    } else if (d.kind === 'cut') {
      setCut([...d.start, ...p])
      return
    } else if (d.kind === 'add') {
      const [x0, y0] = d.start
      // baskın eksene kilitle: planlar dik açılı
      let seg = Math.abs(p[0] - x0) >= Math.abs(p[1] - y0) ? [x0, y0, p[0], y0, t0] : [x0, y0, x0, p[1], t0]
      seg = snapAlong(snapAlong(seg.map(round1), 0, next, -1, tol), 1, next, -1, tol)
      next.push(seg)
    }
    setDraft(next)
  }

  function onUp() {
    const d = drag.current
    drag.current = null
    if (d?.kind === 'cut') {
      if (cut) cutOpening([cut[0], cut[1]], [cut[2], cut[3]])
      setCut(null)
      return
    }
    if (!d || !draft) return setDraft(null)
    const next = draft.filter((s) => len(s) >= 2) // sıfır uzunluklu duvar kalmasın
    setDraft(null)
    if (d.kind === 'add') {
      if (len(draft[draft.length - 1]) < t0 * 2) return // yanlışlıkla tık: duvar ekleme
      setSel(next.length - 1)
    }
    commit(next)
  }

  function removeSelected() {
    if (sel === null) return
    commit(segments.filter((_, i) => i !== sel))
    setSel(null)
  }

  function onKey(e) {
    if (sel === null) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      return removeSelected()
    }
    const step = e.shiftKey ? 10 : 1
    const mv = { ArrowLeft: [0, -step], ArrowRight: [0, step], ArrowUp: [1, -step], ArrowDown: [1, step] }[e.key]
    if (!mv) return
    e.preventDefault()
    const s = segments[sel]
    const ax = isH(s) ? 1 : 0
    if (mv[0] !== ax) return // duvar yalnızca kendi dik ekseninde kayar
    const next = segments.map((x) => [...x])
    next[sel][ax] = round1(next[sel][ax] + mv[1])
    next[sel][ax + 2] = round1(next[sel][ax + 2] + mv[1])
    commit(next)
  }

  function applyScale() {
    const n = Number(refCm)
    if (refPts.length !== 2 || !(n > 0 && n <= MAX_REF_CM)) return
    const nextState = { ...state, scale: { pts: refPts, cm: n } }
    setState(nextState)
    analyze(nextState)
  }

  function back() {
    if (!undo.length) return
    const prev = undo[undo.length - 1]
    setUndo((u) => u.slice(0, -1))
    const nextState = { ...state, segments: prev === analysis.segments && !state.segments ? null : prev }
    setState(nextState)
    analyze(nextState)
  }

  const rooms = analysis.rooms
  const names = state.names ?? {}
  const selSeg = sel !== null ? segments[sel] : null
  const hint = TOOLS.find((t) => t[0] === tool)[2]
  const refOk = refPts.length === 2 && Number(refCm) > 0 && Number(refCm) <= MAX_REF_CM

  return (
    <div className="measure">
      <div className="measure-bar">
        <div className="segmented" role="group" aria-label="Araç">
          {TOOLS.map(([id, text]) => (
            <button key={id} aria-pressed={tool === id} onClick={() => { setTool(id); setSel(null) }}>{text}</button>
          ))}
        </div>
        {tool === 'scale' && (
          <span className="inline">
            <label htmlFor="ref-cm">Gerçek uzunluk</label>
            <input id="ref-cm" className="field field-sm" type="number" min="1" max={MAX_REF_CM} placeholder="cm" value={refCm} onChange={(e) => setRefCm(e.target.value)} />
            cm
            <button className="cta cta-sm" onClick={applyScale} disabled={!refOk || busy}>Ölçeği uygula</button>
          </span>
        )}
        <span className="inline">
          {sel !== null && <button className="ghost" onClick={removeSelected}>Duvarı sil</button>}
          <button className="ghost" onClick={back} disabled={!undo.length || busy}>Geri al</button>
          <button
            className="ghost"
            onClick={() => { const s = { ...state, segments: null }; setUndo([]); setState(s); analyze(s) }}
            disabled={!state.segments || busy}
          >
            Otomatiğe dön
          </button>
        </span>
      </div>
      <p className="tool-hint" id="tool-hint">
        {hint}
        {state.scale ? ` · Ölçek: ${state.scale.cm.toLocaleString('tr-TR')} cm` : ' · Ölçek girilmedi (duvar 20 cm varsayılıyor)'}
        {busy ? ' · analiz ediliyor…' : ''}
      </p>
      {error && <div className="alert" role="alert">{error}</div>}

      <div className="measure-body">
        <div className="measure-canvas" ref={zoomView}>
          <div className="measure-img" ref={zoomInner}>
            <img src={showWalls ? analysis.wall_image : analysis.overlay_image} alt="Kat planı ve duvarlar" draggable="false" />
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className={`editor tool-${tool}`}
              tabIndex={0}
              role="application"
              aria-label="Duvar düzenleyici. Seçili duvarı ok tuşlarıyla taşıyın, Delete ile silin."
              aria-describedby="tool-hint"
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerLeave={onUp}
              onKeyDown={onKey}
            >
              {analysis.openings.map((o, i) => (
                <line
                  key={`o${i}`}
                  className={`opening opening-${o.kind}${o.manual ? ' is-manual' : ''}`}
                  x1={o.seg[0]} y1={o.seg[1]} x2={o.seg[2]} y2={o.seg[3]}
                  strokeWidth={Math.max(tool === 'opening' ? 10 : 3, o.seg[4])}
                  onPointerDown={tool === 'opening' ? (e) => { e.stopPropagation(); toggleOpening(o) } : undefined}
                />
              ))}
              {segments.map((s, i) => (
                <g key={i}>
                  <line className={`wall${i === sel ? ' is-sel' : ''}`} x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} strokeWidth={s[4]} />
                  {/* görünmez geniş tutamak: ince duvarlar da kolay seçilsin */}
                  <line className="wall-hit" x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} strokeWidth={Math.max(s[4], 14)} onPointerDown={(e) => startMove(e, i)} />
                </g>
              ))}
              {selSeg && tool === 'select' && [0, 1].map((end) => (
                <circle key={end} className="handle" cx={end ? selSeg[2] : selSeg[0]} cy={end ? selSeg[3] : selSeg[1]} r={Math.max(6, t0 * 0.7)} onPointerDown={(e) => startEnd(e, sel, end)} />
              ))}
              {selSeg && scale && (
                <text className="len-tag" x={(selSeg[0] + selSeg[2]) / 2} y={(selSeg[1] + selSeg[3]) / 2 - selSeg[4]} fontSize={Math.max(12, W / 60)}>
                  {cm(len(selSeg)).toLocaleString('tr-TR')} cm{analysis.scale_estimated ? ' (tahmini)' : ''}
                </text>
              )}
              {cut && <line className="cut" x1={cut[0]} y1={cut[1]} x2={cut[2]} y2={cut[3]} />}
              {tool === 'scale' && refPts.length === 2 && (
                <line className="ref" x1={refPts[0][0] * W} y1={refPts[0][1] * H} x2={refPts[1][0] * W} y2={refPts[1][1] * H} />
              )}
              {tool === 'scale' && refPts.map((p, i) => <circle key={`r${i}`} className="ref-pin" cx={p[0] * W} cy={p[1] * H} r={Math.max(5, W / 150)} />)}
            </svg>
            {!showWalls && rooms.map((r) => (
              <span key={r.id} className="room-tag" style={{ left: `${r.center[0] * 100}%`, top: `${r.center[1] * 100}%` }}>
                {names[r.id] ? `${names[r.id]} · ` : ''}{r.area_m2 != null ? `${r.area_m2.toLocaleString('tr-TR')} m²` : `Oda ${r.id}`}
              </span>
            ))}
          </div>
        </div>

        <aside className="measure-side" aria-label="Analiz sonucu">
          <div className="segmented" role="group" aria-label="Görünüm">
            <button aria-pressed={!showWalls} onClick={() => setShowWalls(false)}>Plan</button>
            <button aria-pressed={showWalls} onClick={() => setShowWalls(true)}>Duvar haritası</button>
          </div>
          {!analysis.walls_found && !state.segments && <p className="warn">Duvar bulunamadı. "Duvar ekle" ile duvarları çizebilirsiniz.</p>}
          <dl className="stats">
            <dt>Toplam alan</dt>
            <dd>{analysis.total_area_m2 != null ? `${analysis.total_area_m2.toLocaleString('tr-TR')} m²` : 'Ölçek girilmedi'}</dd>
            <dt>Duvar kalınlığı</dt>
            <dd>{analysis.wall_thickness_cm != null ? `${analysis.wall_thickness_cm.toLocaleString('tr-TR')} cm` : `${analysis.wall_thickness_px} px`}</dd>
            <dt>Duvar / oda</dt>
            <dd>{segments.length} / {rooms.length}</dd>
            <dt>Kapı / pencere</dt>
            <dd>
              {analysis.openings.filter((o) => o.kind === 'door').length} / {analysis.openings.filter((o) => o.kind === 'window').length}
            </dd>
          </dl>
          <ul className="rooms">
            {rooms.map((r) => (
              <li key={r.id}>
                <input
                  className="room-name"
                  aria-label={`Oda ${r.id} adı`}
                  placeholder={`Oda ${r.id}`}
                  maxLength={30}
                  value={names[r.id] ?? ''}
                  onChange={(e) => setState({ ...state, names: { ...names, [r.id]: e.target.value } })}
                />
                <span>{r.area_m2 != null ? `${r.area_m2.toLocaleString('tr-TR')} m²` : '—'}</span>
              </li>
            ))}
          </ul>
          {analysis.openings.length > 0 && (
            <details className="openings">
              <summary>Kapı ve pencere genişlikleri</summary>
              <ul>
                {analysis.openings.map((o, i) => (
                  <li key={i}>
                    <span>{o.kind === 'door' ? 'Kapı' : 'Pencere'} {i + 1}{o.manual ? ' ✎' : ''}</span>
                    <span>{o.width_cm} cm{analysis.scale_estimated ? '*' : ''}</span>
                    <button className="link" onClick={() => toggleOpening(o)} disabled={busy} aria-label={`${o.kind === 'door' ? 'Kapı' : 'Pencere'} ${i + 1}: ${o.kind === 'door' ? 'pencere' : 'kapı'} yap`}>
                      {o.kind === 'door' ? '→ pencere' : '→ kapı'}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="foot">Odalar ve açıklıklar duvarlardan hesaplanır. Düzeltmeler render, 3D ve DXF'e de gider.{analysis.scale_estimated ? ' * Ölçek girilmeden tahmini.' : ''}</p>
        </aside>
      </div>
    </div>
  )
}
