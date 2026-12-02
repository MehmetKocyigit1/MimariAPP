import { useEffect, useRef, useState } from 'react'
import { editPrompt } from './commands.js'

const BRUSH = '#8b5cf6'

// Render üzerinde fırçayla bölge boyama + "ne olsun" kutusu. onApply(maskBlob, englishPrompt, turkishText)
export default function RegionEdit({ src, busy, onApply, onCancel }) {
  const canvas = useRef(null)
  const [size, setSize] = useState(40) // fırça çapı, görsel pikseli
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const [painted, setPainted] = useState(false)
  const last = useRef(null)

  // tuval görselin gerçek çözünürlüğünde: maske render ile birebir örtüşür
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      canvas.current.width = img.naturalWidth
      canvas.current.height = img.naturalHeight
    }
    img.src = src
  }, [src])

  const at = (e) => {
    const c = canvas.current
    const r = c.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height]
  }
  const stroke = (from, to) => {
    const g = canvas.current.getContext('2d')
    g.strokeStyle = g.fillStyle = BRUSH
    g.lineWidth = size
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(...from)
    g.lineTo(...to)
    g.stroke()
    setPainted(true)
  }
  const down = (e) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    last.current = at(e)
    stroke(last.current, last.current)
  }
  const move = (e) => {
    if (!last.current) return
    const p = at(e)
    stroke(last.current, p)
    last.current = p
  }
  const up = () => {
    last.current = null
  }
  const clear = () => {
    const c = canvas.current
    c.getContext('2d').clearRect(0, 0, c.width, c.height)
    setPainted(false)
  }

  async function apply(e) {
    e.preventDefault()
    const prompt = editPrompt(text)
    if (!painted) return setHint('Önce düzenlenecek yeri fırçayla boyayın.')
    if (!prompt) return setHint('Anlayamadım. Örnek: "beyaz mermer yap", "ceviz parke", "buraya bitki koy", "lacivert boya", "bunu kaldır".')
    setHint('')
    // maske: boyanan yer beyaz, kalanı siyah
    const c = canvas.current
    const m = document.createElement('canvas')
    m.width = c.width
    m.height = c.height
    const g = m.getContext('2d')
    g.fillStyle = '#000'
    g.fillRect(0, 0, m.width, m.height)
    g.globalCompositeOperation = 'lighter'
    g.filter = 'brightness(0) invert(1)' // boyanan pikselleri beyaza çevirir
    g.drawImage(c, 0, 0)
    const blob = await new Promise((ok) => m.toBlob(ok, 'image/png'))
    onApply(blob, prompt, text.trim())
  }

  return (
    <div className="region-edit">
      <div className="region-stage">
        <img src={src} alt="Düzenlenecek render" draggable={false} />
        <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Düzenlenecek bölgeyi boyayın" />
      </div>
      <form className="region-tools" onSubmit={apply}>
        <label className="inline">
          Fırça
          <input type="range" min="10" max="160" value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Fırça boyutu" />
        </label>
        <button type="button" className="ghost" onClick={clear} disabled={!painted}>Temizle</button>
        <input className="field" maxLength={120} placeholder='Ne olsun? Örn. "beyaz mermer yap"' value={text} onChange={(e) => setText(e.target.value)} aria-label="Boyanan yere ne yapılsın" />
        <button className="cta cta-sm" disabled={busy}>Uygula</button>
        <button type="button" className="ghost" onClick={onCancel}>Vazgeç</button>
      </form>
      {hint && <p className="hint" role="status">{hint}</p>}
    </div>
  )
}
