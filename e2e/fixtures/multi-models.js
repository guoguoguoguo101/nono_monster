const points = [-1,-1,0, 1,-1,0, 0,1,0]
export const objFixture = () => Buffer.from('mtllib missing.mtl\no Triangle\nv -1 -1 0\nv 1 -1 0\nv 0 1 0\nusemtl color\nf 1 2 3\n')
export const stlFixture = () => Buffer.from('solid triangle\n facet normal 0 0 1\n  outer loop\n   vertex -1 -1 0\n   vertex 1 -1 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid triangle\n')
export function binaryStlFixture() {
  const buffer = Buffer.alloc(134);buffer.write('Nonomonster generated triangle');buffer.writeUInt32LE(1,80)
  const values=[0,0,1,...points];values.forEach((v,i)=>buffer.writeFloatLE(v,84+i*4));return buffer
}
const geometry = [
  { name:'Vertices',values:[{type:'d',value:points}] },
  { name:'PolygonVertexIndex',values:[{type:'i',value:[0,1,-3]}] },
]
const fbxNodes = () => [
  {name:'FBXHeaderExtension',children:[{name:'FBXVersion',values:[7400]}]},
  {name:'Objects',children:[
    {name:'Geometry',values:[1,'Geometry::Triangle','Mesh'],children:geometry},
    {name:'Model',values:[2,'Model::Triangle','Mesh'],children:[{name:'Version',values:[232]}]},
  ]},
  {name:'Connections',children:[{name:'C',values:['OO',1,2]},{name:'C',values:['OO',2,0]}]},
]
function addTexture(nodes, content) {
  const filename=content?'embedded.png':'https://model-texture.invalid/private.png'
  nodes[1].children.push(
    {name:'Material',values:[5,'Material::Texture',''],children:[{name:'ShadingModel',values:['phong']}]},
    {name:'Texture',values:[3,'Texture::Image',''],children:[{name:'FileName',values:[filename]}]},
    {name:'Video',values:[4,'Video::Image','Clip'],children:[{name:'Filename',values:[filename]},...(content?[{name:'Content',values:[content]}]:[])]},
  )
  nodes[2].children.push({name:'C',values:['OO',4,3]},{name:'C',values:['OP',3,5,'DiffuseColor']},{name:'C',values:['OO',5,2]})
}
export function asciiFbxFixture({ externalTexture = false, embeddedTexture = null } = {}) {
  function line(node,depth=0){
    const indent='\t'.repeat(depth),values=node.values||[],children=node.children||[]
    if(values[0]?.type)return `${indent}${node.name}: *${values[0].value.length} {\n${indent}\ta: ${values[0].value.join(',')}\n${indent}}\n`
    const body=values.map(v=>typeof v==='string'?JSON.stringify(v):v).join(', ')
    return children.length?`${indent}${node.name}: ${body} {\n${children.map(n=>line(n,depth+1)).join('')}${indent}}\n`:`${indent}${node.name}: ${body}\n`
  }
  const nodes=fbxNodes()
  if(externalTexture||embeddedTexture)addTexture(nodes,embeddedTexture?.toString('base64'))
  return Buffer.from('; FBX 7.4.0 project file\n'+nodes.map(n=>line(n)).join(''))
}
export function binaryFbxFixture({ embeddedTexture = null } = {}){
  function property(value){
    if(typeof value==='string'){const b=Buffer.from(value),h=Buffer.alloc(5);h.write('S');h.writeUInt32LE(b.length,1);return Buffer.concat([h,b])}
    if(typeof value==='number'){const b=Buffer.alloc(9);b.write('L');b.writeBigInt64LE(BigInt(value),1);return b}
    if(value.type==='r'){const h=Buffer.alloc(5);h.write('R');h.writeUInt32LE(value.value.length,1);return Buffer.concat([h,value.value])}
    const width=value.type==='d'?8:4,data=Buffer.alloc(width*value.value.length),h=Buffer.alloc(13);h.write(value.type);h.writeUInt32LE(value.value.length,1);h.writeUInt32LE(0,5);h.writeUInt32LE(data.length,9)
    value.value.forEach((n,i)=>width===8?data.writeDoubleLE(n,i*8):data.writeInt32LE(n,i*4));return Buffer.concat([h,data])
  }
  function node(value,start){
    const name=Buffer.from(value.name),props=Buffer.concat((value.values||[]).map(property)),header=Buffer.alloc(13)
    let offset=start+13+name.length+props.length;const children=[]
    for(const child of value.children||[]){const b=node(child,offset);children.push(b);offset+=b.length}
    const end=Buffer.alloc(children.length?13:0);offset+=end.length;header.writeUInt32LE(offset,0);header.writeUInt32LE((value.values||[]).length,4);header.writeUInt32LE(props.length,8);header.writeUInt8(name.length,12)
    return Buffer.concat([header,name,props,...children,end])
  }
  const header=Buffer.concat([Buffer.from('Kaydara FBX Binary  \0\x1a\0'),Buffer.alloc(4)]);header.writeUInt32LE(7400,23)
  let offset=header.length;const definitions=fbxNodes();if(embeddedTexture)addTexture(definitions,{type:'r',value:embeddedTexture})
  const nodes=definitions.map(n=>{const b=node(n,offset);offset+=b.length;return b})
  return Buffer.concat([header,...nodes,Buffer.alloc(189)])
}
