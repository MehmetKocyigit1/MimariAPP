// "Özelleştir" sekmesi: komut kutusuyla yapılabilen her şey tıklanabilir seçenek olarak (yanında canlı 3D).
// Durumu doğrudan planState'e yazar; komut kutusu (commands.js) ile aynı alanlar.
import { GARDEN_KIT, GARDEN_KIT_TREES, GARDEN_LABEL, ROOF_COLORS, ROOF_LABEL, TREE_NAMES, WALL_COLORS } from './commands.js'
import { MATERIALS, PACKAGES, PARTS, packageOf } from './materials.js'

const hex = (n) => `#${n.toString(16).padStart(6, '0')}`
const MAX_TREES = 30 // commands.js ile aynı sınır
const ROOF_NEEDED = new Set(['solar', 'chimney']) // çatıya oturur: çatı yoksa kırma çatı kurulur
const COLOR_NAME = (k) => k.charAt(0).toLocaleUpperCase('tr') + k.slice(1).replace('acik', 'açık').replace('sari', 'sarı').replace('kirmizi', 'kırmızı')

function Swatches({ colors, value, onChange, label }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      <button type="button" className="swatch-btn swatch-none" aria-pressed={!value} onClick={() => onChange('')} title="Stile göre">∅</button>
      {Object.entries(colors).map(([k, [c]]) => (
        <button key={k} type="button" className="swatch-btn" style={{ background: hex(c) }} aria-pressed={value === k} title={COLOR_NAME(k)} aria-label={COLOR_NAME(k)} onClick={() => onChange(k)} />
      ))}
    </div>
  )
}

function Seg({ items, value, onChange, label }) {
  return (
    <div className="segmented seg-wrap" role="group" aria-label={label}>
      {items.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}
    </div>
  )
}

export default function Customize({ state, setState }) {
  const set = (patch) => setState({ ...state, ...patch })
  const garden = state.garden ?? {}
  const trees = garden.trees ?? []
  const treeCount = (k) => trees.find((t) => t.kind === k)?.count ?? 0
  const total = trees.reduce((n, t) => n + t.count, 0)
  const setTree = (k, n) => {
    const rest = trees.filter((t) => t.kind !== k)
    set({ garden: { ...garden, trees: n > 0 ? [...rest, { kind: k, count: n }] : rest } })
  }
  const toggleGarden = (k) => {
    const on = !garden[k]
    set({ garden: { ...garden, [k]: on }, ...(on && ROOF_NEEDED.has(k) && !state.roof ? { roof: 'kirma' } : {}) })
  }

  return (
    <div className="custom-panel">
      <section className="group">
        <h2 className="label">Çatı</h2>
        <Seg label="Çatı türü" value={state.roof ?? ''} onChange={(v) => set({ roof: v })} items={[['', 'Yok'], ...Object.entries(ROOF_LABEL).map(([k, v]) => [k, v.charAt(0).toLocaleUpperCase('tr') + v.slice(1)])]} />
        {state.roof && state.roof !== 'duz' && (
          <>
            <span className="hint">Rengi</span>
            <Swatches label="Çatı rengi" colors={ROOF_COLORS} value={state.roof_color ?? ''} onChange={(v) => set({ roof_color: v })} />
          </>
        )}
      </section>

      <section className="group">
        <h2 className="label">Cephe ve duvar rengi</h2>
        <Swatches label="Duvar rengi" colors={WALL_COLORS} value={state.wall_color ?? ''} onChange={(v) => set({ wall_color: v })} />
      </section>

      <section className="group">
        <h2 className="label">Kat ve yükseklik</h2>
        <Seg label="Kat sayısı" value={state.extra_floors ?? 0} onChange={(v) => set({ extra_floors: v })} items={[[0, 'Tek kat'], [1, 'Dubleks'], [2, 'Tripleks']]} />
        <label className="toggle-row"><input type="checkbox" checked={Boolean(state.elevator)} onChange={(e) => set({ elevator: e.target.checked })} /> Cam asansör</label>
        <label className="inline material-row">
          <span>Tavan yüksekliği</span>
          <span className="inline">
            <input type="range" min="240" max="400" step="10" value={state.wall_height_cm ?? 270} onChange={(e) => set({ wall_height_cm: Number(e.target.value) })} aria-label="Tavan yüksekliği (cm)" />
            {state.wall_height_cm ?? 270} cm
          </span>
        </label>
      </section>

      <section className="group">
        <h2 className="label">Malzeme ve kapılar</h2>
        <Seg label="Malzeme paketi" value={PARTS.some((p) => state.materials?.[p]) ? packageOf(state.materials) || 'ozel' : ''} onChange={(v) => v !== 'ozel' && set({ materials: v ? Object.fromEntries(PARTS.map((p) => [p, PACKAGES[v][p]])) : {} })}
          items={[['', 'Stile göre'], ...Object.entries(PACKAGES).map(([id, pk]) => [id, pk.label]), ...(packageOf(state.materials) === '' && PARTS.some((p) => state.materials?.[p]) ? [['ozel', 'Özel']] : [])]} />
        {PARTS.map((p) => (
          <label key={p} className="inline material-row">
            <span>{MATERIALS[p].label}</span>
            <select className="field field-sm" value={state.materials?.[p] ?? ''} onChange={(e) => set({ materials: { ...state.materials, [p]: e.target.value } })}>
              <option value="">Stile göre</option>
              {Object.entries(MATERIALS[p].options).map(([id, o]) => <option key={id} value={id}>{o[0]}</option>)}
            </select>
          </label>
        ))}
      </section>

      <section className="group">
        <h2 className="label">Bahçe</h2>
        <button type="button" className="ghost" onClick={() => set({ garden: { ...garden, ...GARDEN_KIT, trees: trees.length ? trees : GARDEN_KIT_TREES } })}>Hazır bahçe düzeni</button>
        <div className="toggle-grid">
          {Object.entries(GARDEN_LABEL).map(([k, label]) => (
            <label key={k} className="toggle-row"><input type="checkbox" checked={Boolean(garden[k])} onChange={() => toggleGarden(k)} /> {label.charAt(0).toLocaleUpperCase('tr') + label.slice(1)}</label>
          ))}
        </div>
      </section>

      <section className="group">
        <h2 className="label">Ağaçlar <span className="count">{total}/{MAX_TREES}</span></h2>
        {Object.entries(TREE_NAMES).map(([k, [name]]) => (
          <div key={k} className="inline material-row">
            <span>{name.charAt(0).toLocaleUpperCase('tr') + name.slice(1)}</span>
            <span className="size-tools">
              <button type="button" onClick={() => setTree(k, treeCount(k) - 1)} disabled={!treeCount(k)} aria-label={`${name} azalt`}>−</button>
              <span>{treeCount(k)}</span>
              <button type="button" onClick={() => setTree(k, treeCount(k) + 1)} disabled={total >= MAX_TREES} aria-label={`${name} ekle`}>+</button>
            </span>
          </div>
        ))}
      </section>
      <p className="foot">Güneşin şehir, ay ve saati 3D görünümün üst çubuğunda. Değişiklikler render'a da gider.</p>
    </div>
  )
}
