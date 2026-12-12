import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { modelFormat, ALTERNATE_MODEL_PREVIEW_MAX_BYTES } from '../../shared/model-formats.js'

const MAX_VERTICES = 2_000_000

export function createMultiModelViewer(host) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none'
  host.append(renderer.domElement)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, .001, 100)
  camera.position.set(1.8, 1.2, 2.5)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.minDistance = .15; controls.maxDistance = 15; controls.enableDamping = false
  scene.add(new THREE.HemisphereLight(0xffffff, 0x65759c, 2.4))
  const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(3, 5, 4); scene.add(light)
  const fill = new THREE.DirectionalLight(0xbacfff, 1); fill.position.set(-3, 1, -3); scene.add(fill)
  let root, disposed = false, warning = '', texturesStarted = false, finishTextures
  const ownedUrls = new Set()
  const texturesReady = new Promise(resolve => { finishTextures = resolve })
  const placeholder = document.createElement('canvas'); placeholder.width = placeholder.height = 1
  placeholder.getContext('2d').fillStyle = '#b8c6db'; placeholder.getContext('2d').fillRect(0, 0, 1, 1)
  const manager = new THREE.LoadingManager()
  manager.onStart = () => { texturesStarted = true }
  manager.onLoad = () => finishTextures()
  manager.onError = () => { warning = '部分贴图无法读取，当前显示模型及可用材质。' }
  manager.setURLModifier(url => {
    if (url.startsWith('blob:')) { ownedUrls.add(url); return url }
    if (/^data:image\/(png|jpeg|gif|webp|bmp|avif);base64,/i.test(url)) return url
    warning = '模型引用了单独的贴图文件，当前使用基础材质。可导出带内嵌贴图的 FBX 或 GLB。'
    return placeholder.toDataURL('image/png')
  })
  const draw = () => { if (!disposed) renderer.render(scene, camera) }
  const resize = () => {
    if (disposed) return
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight)
    renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); draw()
  }
  const observer = new ResizeObserver(resize); observer.observe(host)
  controls.addEventListener('change', draw); resize()
  const disposeObject = object => {
    const resources = new Set()
    object?.traverse(node => {
      if (node.geometry) resources.add(node.geometry)
      for (const material of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) {
        resources.add(material)
        for (const value of Object.values(material)) if (value?.isTexture) resources.add(value)
      }
    })
    resources.forEach(resource => resource.dispose())
  }
  return {
    get isConnected() { return !disposed && host.isConnected },
    get warning() { return warning },
    updateComplete: Promise.resolve(), dismissPoster() {}, jumpCameraToGoal: draw,
    async load(blob, name, signal) {
      if (blob.size > ALTERNATE_MODEL_PREVIEW_MAX_BYTES) throw new Error('此格式的在线预览暂限 32 MB，较大模型请转为 GLB；原文件仍可下载。')
      const format = modelFormat(name), bytes = await blob.arrayBuffer()
      signal?.throwIfAborted()
      if (disposed) throw new DOMException('模型预览已关闭', 'AbortError')
      if (format === 'fbx') {
        const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
        signal?.throwIfAborted(); if (disposed) throw new DOMException('模型预览已关闭', 'AbortError')
        const createUrl = URL.createObjectURL
        try {
          URL.createObjectURL = blob => { const url = createUrl.call(URL, blob); ownedUrls.add(url); return url }
          root = new FBXLoader(manager).parse(bytes, '')
        } finally { URL.createObjectURL = createUrl }
      } else if (format === 'obj') {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
        signal?.throwIfAborted(); if (disposed) throw new DOMException('模型预览已关闭', 'AbortError')
        const source = new TextDecoder().decode(bytes)
        root = new OBJLoader(manager).parse(source)
        if (/^\s*(mtllib|usemtl)\s+/m.test(source)) warning = 'OBJ 的 MTL 和外部贴图未包含在单文件中，当前以基础材质显示。'
      } else if (format === 'stl') {
        const { STLLoader } = await import('three/addons/loaders/STLLoader.js')
        signal?.throwIfAborted(); if (disposed) throw new DOMException('模型预览已关闭', 'AbortError')
        const geometry = new STLLoader(manager).parse(bytes)
        root = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: geometry.hasColors ? 0xffffff : 0x9db6df, roughness: .65, metalness: .05, vertexColors: !!geometry.hasColors, side: THREE.DoubleSide }))
      } else throw new Error('不支持此模型格式')
      let vertices = 0, meshes = 0
      root.traverse(node => {
        if (!node.isMesh) return
        meshes++; vertices += node.geometry?.getAttribute('position')?.count || 0
      })
      if (!meshes || vertices < 3) throw new Error('没有找到可显示的模型网格，请检查模型文件。')
      if (vertices > MAX_VERTICES) throw new Error('模型面数较多，请简化网格或转为 GLB 后预览。')
      root.traverse(node => {
        if (!node.isMesh) return
        if (!node.geometry.getAttribute('normal')) node.geometry.computeVertexNormals()
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) if (material) material.side = THREE.DoubleSide
      })
      let textureTimer
      if (texturesStarted) {
        try { await Promise.race([texturesReady, new Promise(resolve => { textureTimer = setTimeout(() => { warning = '部分贴图尚未就绪，先显示模型。'; resolve() }, 8000) })]) }
        finally { clearTimeout(textureTimer) }
      }
      signal?.throwIfAborted()
      if (disposed) throw new DOMException('模型预览已关闭', 'AbortError')
      root.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(root), size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3())
      const edge = Math.max(size.x, size.y, size.z)
      if (!Number.isFinite(edge) || edge <= 0 || ![center.x,center.y,center.z].every(Number.isFinite)) throw new Error('模型尺寸无效，无法预览。')
      const frame = new THREE.Group(); frame.add(root); frame.scale.setScalar(1 / edge); frame.position.copy(center).multiplyScalar(-1 / edge); scene.add(frame)
      const distance = 1.25 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.max(1, 1 / camera.aspect)
      camera.position.set(.7, .45, 1).normalize().multiplyScalar(distance)
      controls.target.set(0,0,0); controls.update(); draw()
    },
    async toBlob() {
      if (disposed) throw new Error('模型预览已关闭')
      draw()
      return new Promise((resolve, reject) => renderer.domElement.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成模型预览图')), 'image/png'))
    },
    dispose() {
      if (disposed) return
      disposed = true; observer.disconnect(); controls.dispose(); disposeObject(root); root = null; scene.clear()
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
      ownedUrls.forEach(url => URL.revokeObjectURL(url)); ownedUrls.clear(); finishTextures()
    },
  }
}
