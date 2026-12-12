export function modelFixture(padding = 0) {
  const positions = new Float32Array([-1,-1,0, 1,-1,0, 0,1.2,0])
  const binary = Buffer.alloc(positions.byteLength + Math.ceil(padding / 4) * 4)
  Buffer.from(positions.buffer).copy(binary)
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0', generator: 'Nonomonster preview test' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.1,0.65,0.4,1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: binary.length }], bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1,-1,0], max: [1,1.2,0] }],
  }))
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20); json.copy(padded)
  const header = Buffer.alloc(20); header.write('glTF'); header.writeUInt32LE(2,4); header.writeUInt32LE(28+padded.length+binary.length,8); header.writeUInt32LE(padded.length,12); header.writeUInt32LE(0x4e4f534a,16)
  const binHeader = Buffer.alloc(8); binHeader.writeUInt32LE(binary.length); binHeader.writeUInt32LE(0x004e4942,4)
  return Buffer.concat([header,padded,binHeader,binary])
}
