// "Duvar ve kapı" sekmesi: evin yapısıyla ilgili her şey (seçili kata özel açıklıklar, kapı stili, doğrama, duvar rengi,
// tavan yüksekliği). Açıklık araçları seçiliyken yandaki 3D'de duvara/açıklığa tıklanır.
import { Swatches } from './Customize.jsx'
import { WALL_COLORS } from './commands.js'
import { FRAME_COLORS, OPEN_TOOLS } from './doors.js'
import { MATERIALS } from './materials.js'

const hex = (n) => `#${n.toString(16).padStart(6, '0')}`

export default function Structure({ state, setState, floorPicker, tool, setTool, widths, setWidths, hasEdits, onReset, onGoMeasure }) {
  const set = (patch) => setState({ ...state, ...patch })
  return (
    <div className="custom-panel">
      {floorPicker}
      <section className="group">
        <h2 className="label">Kapı, pencere, cam</h2>
        <p className="foot">Aracı seç, yandaki 3D'de duvara ya da açıklığa tıkla. Değişiklik yalnızca seçili kata uygulanır.</p>
        {Object.entries(OPEN_TOOLS).map(([id, [label, kind, w]]) => (
          <div key={id} className="tool-row">
            <button type="button" className={`ghost door-tool${tool === id ? ' is-active' : ''}`} aria-pressed={tool === id} onClick={() => setTool(id)}>
              {label} <small>{w ? 'duvara tıkla' : 'açıklığa tıkla'}</small>
            </button>
            {w > 0 && (
              <label className="inline width-field">
                <input className="field field-sm" type="number" min="50" max="600" step="10" value={widths[kind] ?? w}
                  onChange={(e) => setWidths({ ...widths, [kind]: Math.min(600, Math.max(50, Number(e.target.value) || w)) })} aria-label={`${label} genişliği (cm)`} />
                cm
              </label>
            )}
          </div>
        ))}
        {hasEdits && <button type="button" className="ghost" onClick={onReset}>Bu kattaki açıklık değişikliklerini geri al</button>}
      </section>

      <section className="group">
        <h2 className="label">Kapı ve doğrama</h2>
        <label className="inline material-row">
          <span>Kapı stili</span>
          <select className="field field-sm" value={state.materials?.door ?? ''} onChange={(e) => set({ materials: { ...state.materials, door: e.target.value } })}>
            <option value="">Stile göre</option>
            {Object.entries(MATERIALS.door.options).map(([id, o]) => <option key={id} value={id}>{o[0]}</option>)}
          </select>
        </label>
        <span className="hint">Pencere ve cam doğraması</span>
        <div className="swatches" role="group" aria-label="Doğrama rengi">
          {Object.entries(FRAME_COLORS).map(([k, [name, c]]) => (
            <button key={k} type="button" className="swatch-btn" style={{ background: hex(c) }} aria-pressed={(state.frame_color ?? 'antrasit') === k} title={name} aria-label={name} onClick={() => set({ frame_color: k })} />
          ))}
        </div>
      </section>

      <section className="group">
        <h2 className="label">Duvarlar</h2>
        <span className="hint">Duvar ve cephe rengi</span>
        <Swatches label="Duvar rengi" colors={WALL_COLORS} value={state.wall_color ?? ''} onChange={(v) => set({ wall_color: v })} />
        <label className="inline material-row">
          <span>Tavan yüksekliği</span>
          <span className="inline">
            <input type="range" min="240" max="400" step="10" value={state.wall_height_cm ?? 270} onChange={(e) => set({ wall_height_cm: Number(e.target.value) })} aria-label="Tavan yüksekliği (cm)" />
            {state.wall_height_cm ?? 270} cm
          </span>
        </label>
        <button type="button" className="ghost" onClick={onGoMeasure}>Duvar ekle, sil, taşı → Ölçü sekmesi</button>
        <p className="foot">Duvarların yeri ve kalınlığı plandan gelir; Ölçü sekmesinde düzenlenir ve tüm katlara uygulanır.</p>
      </section>
    </div>
  )
}
