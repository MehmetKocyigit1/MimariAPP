import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { panoMaterial } from './pano.js'

const LOOK = 0.005 // sürükleme hassasiyeti (rad/px)

// 360° tur izleyicisi: sürükle = etrafa bak, tekerlek = yakınlaş, odalardaki noktaya tıkla = o odaya geç.
// pano: { image_url, pos: [x, y] plan px, room }; others: aynı turdaki diğer odalar; scale: plan px / m
export default function PanoViewer({ src, pos, others = [], ppm = 50, onGo }) {
  const host = useRef(null)
  const latest = useRef({ others, onGo })
  useEffect(() => {
    latest.current = { others, onGo }
  })

  useEffect(() => {
    const el = host.current
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera(75, 1, 0.1, 100)
    const tex = new THREE.TextureLoader().load(src)
    tex.minFilter = THREE.LinearFilter
    const sky = new THREE.Mesh(new THREE.BoxGeometry(50, 50, 50), panoMaterial(tex))
    scene.add(sky)
    // geçiş noktaları: diğer odaların yönünde, yerde, adı yazılı yuvarlak işaret
    const spots = new THREE.Group()
    scene.add(spots)
    for (const [i, o] of latest.current.others.entries()) {
      const dx = (o.pos[0] - pos[0]) / ppm
      const dz = (o.pos[1] - pos[1]) / ppm
      const d = Math.hypot(dx, dz) || 1
      const c = document.createElement('canvas')
      c.width = 512
      c.height = 128
      const g = c.getContext('2d')
      g.fillStyle = 'rgba(20,16,32,0.72)'
      g.beginPath()
      g.roundRect(4, 4, 504, 120, 60)
      g.fill()
      g.fillStyle = '#a78bfa'
      g.beginPath()
      g.arc(64, 64, 34, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#fff'
      g.font = '600 52px Inter, system-ui, sans-serif'
      g.textBaseline = 'middle'
      g.fillText(o.room ?? `Oda ${i + 1}`, 120, 66)
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.SRGBColorSpace
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }))
      const r = 4
      sp.position.set((dx / d) * r, -0.9, (dz / d) * r)
      sp.scale.set(1.6, 0.4, 1)
      sp.userData.go = i
      spots.add(sp)
    }
    const look = { yaw: 0, pitch: 0 }
    const aim = () => cam.quaternion.setFromEuler(new THREE.Euler(look.pitch, look.yaw, 0, 'YXZ'))
    // ilk bakış: en yakın odaya doğru değil, oda içine (panoramanın ortası planın yukarısı)
    aim()
    let from = null
    let moved = 0
    const down = (e) => {
      from = [e.clientX, e.clientY]
      moved = 0
    }
    const move = (e) => {
      if (!from) return
      look.yaw += (e.clientX - from[0]) * LOOK
      look.pitch = Math.max(-1.3, Math.min(1.3, look.pitch + (e.clientY - from[1]) * LOOK))
      moved += Math.abs(e.clientX - from[0]) + Math.abs(e.clientY - from[1])
      from = [e.clientX, e.clientY]
      aim()
    }
    const ray = new THREE.Raycaster()
    const up = (e) => {
      if (from && moved < 5) {
        const r = renderer.domElement.getBoundingClientRect()
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam)
        const hit = ray.intersectObjects(spots.children)[0]
        if (hit) latest.current.onGo?.(latest.current.others[hit.object.userData.go])
      }
      from = null
    }
    const wheel = (e) => {
      e.preventDefault()
      cam.fov = Math.max(35, Math.min(100, cam.fov + Math.sign(e.deltaY) * 5))
      cam.updateProjectionMatrix()
    }
    const dom = renderer.domElement
    dom.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    dom.addEventListener('wheel', wheel, { passive: false })
    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h)
      cam.aspect = w / h
      cam.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      renderer.render(scene, cam)
    }
    loop()
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      dom.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      dom.removeEventListener('wheel', wheel)
      scene.traverse((o) => {
        o.geometry?.dispose()
        o.material?.map?.dispose()
        o.material?.dispose()
      })
      tex.dispose()
      renderer.dispose()
      el.removeChild(dom)
    }
  }, [src, pos, ppm])

  return (
    <div className="pano">
      <div ref={host} className="pano-canvas" />
      <p className="pano-hint">Sürükle: etrafa bak · tekerlek: yakınlaş{others.length ? ' · mor noktaya tıkla: o odaya geç' : ''}</p>
    </div>
  )
}
