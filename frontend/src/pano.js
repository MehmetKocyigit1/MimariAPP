import * as THREE from 'three'

// 360° panorama (eşdikdörtgen, 2:1). Yön ↔ görsel eşlemesi tek yerde: çekimde ve izlemede aynı formül.
// u = 0,5 planın yukarısına (-z) bakar; u arttıkça saat yönünde (+x tarafı) döner; v = 0,5 ufuk.
const DIR = `
vec3 panoDir(vec2 uv) {
  float lon = (uv.x - 0.5) * 6.28318531;
  float lat = (uv.y - 0.5) * 3.14159265;
  return vec3(cos(lat) * sin(lon), sin(lat), -cos(lat) * cos(lon));
}
vec2 panoUv(vec3 d) {
  d = normalize(d);
  return vec2(atan(d.x, -d.z) / 6.28318531 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
}`

export const PANO_W = 2048
export const PANO_H = 1024

// Sahneden bir noktada panorama: küp kamera → eşdikdörtgen; ACES ton eşleme + sRGB elle (hedef dokuya çizildiği için)
export function capturePano(renderer, scene, pos, exposure = 1.6) {
  const cubeRT = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType })
  const cubeCam = new THREE.CubeCamera(0.05, 200, cubeRT)
  cubeCam.position.copy(pos)
  cubeCam.update(renderer, scene)
  const out = new THREE.WebGLRenderTarget(PANO_W, PANO_H)
  const mat = new THREE.ShaderMaterial({
    uniforms: { cube: { value: cubeRT.texture }, exposure: { value: exposure } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform samplerCube cube; uniform float exposure; varying vec2 vUv; ${DIR}
      vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
      void main() {
        vec3 c = textureCube(cube, panoDir(vUv)).rgb * exposure;
        gl_FragColor = vec4(pow(aces(c), vec3(1.0 / 2.2)), 1.0);
      }`,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
  const qs = new THREE.Scene()
  qs.add(quad)
  const prev = renderer.getRenderTarget()
  const tm = renderer.toneMapping
  renderer.toneMapping = THREE.NoToneMapping
  renderer.setRenderTarget(out)
  renderer.render(qs, new THREE.Camera())
  const px = new Uint8Array(PANO_W * PANO_H * 4)
  renderer.readRenderTargetPixels(out, 0, 0, PANO_W, PANO_H, px)
  renderer.setRenderTarget(prev)
  renderer.toneMapping = tm
  ;[cubeRT, out, mat, quad.geometry].forEach((x) => x.dispose())
  // WebGL satırları alttan başlar: kanvasa ters çevirerek yaz
  const c = document.createElement('canvas')
  c.width = PANO_W
  c.height = PANO_H
  const g = c.getContext('2d')
  const img = g.createImageData(PANO_W, PANO_H)
  for (let y = 0; y < PANO_H; y++) img.data.set(px.subarray((PANO_H - 1 - y) * PANO_W * 4, (PANO_H - y) * PANO_W * 4), y * PANO_W * 4)
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.9)
}

// İzleyici için: içine bakılan kutu, her pikselde yönden panorama dokusu okunur
export function panoMaterial(texture) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: texture } },
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D map; varying vec3 vDir; ${DIR}
      void main() { gl_FragColor = texture2D(map, panoUv(vDir)); }`,
  })
}
