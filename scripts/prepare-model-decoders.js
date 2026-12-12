import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const root = path.resolve('node_modules/three/examples/jsm/libs'), target = path.resolve('public/model-decoders')
for (const file of ['draco/gltf/draco_decoder.js', 'draco/gltf/draco_wasm_wrapper.js', 'draco/gltf/draco_decoder.wasm', 'basis/basis_transcoder.js', 'basis/basis_transcoder.wasm']) {
  const name = file.replace('draco/gltf/', 'draco/')
  mkdirSync(path.dirname(path.join(target, name)), { recursive: true })
  copyFileSync(path.join(root, file), path.join(target, name))
}
// model-viewer loads Meshopt as a classic script, whereas Three ships an ES module.
const meshopt = readFileSync(path.join(root, 'meshopt_decoder.module.js'), 'utf8')
if (!/export\s*\{\s*MeshoptDecoder\s*\};?\s*$/.test(meshopt)) throw new Error('Unexpected Meshopt module format')
writeFileSync(path.join(target, 'meshopt_decoder.js'), meshopt.replace(/export\s*\{\s*MeshoptDecoder\s*\};?\s*$/, 'globalThis.MeshoptDecoder = MeshoptDecoder;\n'))
copyFileSync(path.resolve('node_modules/three/LICENSE'), path.join(target, 'THREE-LICENSE.txt'))
console.log('Prepared local 3D decoders')
