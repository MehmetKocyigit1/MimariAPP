import { useState } from 'react'

// Plan ile render üst üste: ayırıcıyı sürükleyerek duvarların kaymadığını görün.
// Render plandan üretildiği için (tepeden görünüm) aynı oranda; 3D açı render'larında anlamlı değildir.
export default function BeforeAfter({ before, after, label }) {
  const [pos, setPos] = useState(50)
  return (
    <div className="ba" style={{ '--pos': `${pos}%` }}>
      <img src={before} alt="Kat planı" draggable="false" />
      <img src={after} alt={label} className="ba-after" draggable="false" />
      <div className="ba-line" aria-hidden="true" />
      <span className="ba-tag ba-tag-l">Plan</span>
      <span className="ba-tag ba-tag-r">Render</span>
      {/* range girdisi: fare, dokunma ve klavye (oklar) ile çalışan erişilebilir sürgü */}
      <input
        className="ba-range"
        type="range"
        min="0"
        max="100"
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label="Plan ile render arasındaki ayırıcı"
      />
    </div>
  )
}
