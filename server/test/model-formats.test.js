import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { modelFormat,asModelAsset } from '../../shared/model-formats.js'
import { openDatabase } from '../db.js'
import { asciiFbxFixture,binaryFbxFixture,objFixture,stlFixture,binaryStlFixture } from '../../e2e/fixtures/multi-models.js'
const arrayBuffer=buffer=>buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength)

test('recognizes existing model assets without rewriting files or unrelated metadata',()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'nono-model-formats-')),repo=openDatabase(dir)
  try{
    for(const [i,name]of['model.FBX','mesh.obj','print.stl','model.glb'].entries()){
      const value={id:'f_'+i,name,kind:'other',type:'application/octet-stream',uploader:'owner',tags:['原标签'],size:42}
      repo.put('assets',value);assert.equal(repo.get('assets',value.id).kind,'model');assert.equal(repo.list('assets').find(a=>a.id===value.id).kind,'model')
      assert.deepEqual(JSON.parse(repo.db.prepare('SELECT json FROM records WHERE collection=? AND id=?').get('assets',value.id).json),value)
    }
    assert.equal(modelFormat('note.obj.md'),null);assert.equal(asModelAsset({name:'readme.md',kind:'doc'}).kind,'doc')
  }finally{repo.db.close();rmSync(dir,{recursive:true,force:true})}
})
test('real format loaders parse OBJ, ASCII/binary STL and ASCII/binary FBX fixtures',()=>{
  assert.equal(new OBJLoader().parse(objFixture().toString()).children[0].geometry.getAttribute('position').count,3)
  for(const bytes of[stlFixture(),binaryStlFixture()])assert.equal(new STLLoader().parse(arrayBuffer(bytes)).getAttribute('position').count,3)
  for(const bytes of[asciiFbxFixture(),binaryFbxFixture()]){
    const object=new FBXLoader().parse(arrayBuffer(bytes),'');let vertices=0;object.traverse(o=>{if(o.isMesh)vertices+=o.geometry.getAttribute('position').count});assert.equal(vertices,3)
  }
})
