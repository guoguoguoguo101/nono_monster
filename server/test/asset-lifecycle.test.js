import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { createApplication } from '../app.js'

test('multi-project access, soft trash/restore, durable purge, references and stale-undo cleanup', async t => {
  const root=path.resolve('.test-data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,'asset-lifecycle-'))
  let app=createApplication({dataDir:dir}), origin
  const start=async()=>{app.server.listen(0,'127.0.0.1');await once(app.server,'listening');origin='http://127.0.0.1:'+app.server.address().port}
  await start();t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true})})
  let cookie, token
  const call=async(route,{body,method=body?'POST':'GET',expected=200,session=cookie,bearer}={})=>{
    const res=await fetch(origin+route,{method,headers:{...(session?{Cookie:session}:{}),...(bearer?{Authorization:'Bearer '+bearer}:{}),...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body?body instanceof FormData?body:JSON.stringify(body):undefined})
    const data=await res.json().catch(()=>({}));assert.equal(res.status,expected,route+': '+JSON.stringify(data));return{data,res}
  }
  const setup=await call('/api/setup',{body:{username:'owner',password:'lifecycle-test-password',name:'Owner'}});cookie=setup.res.headers.get('set-cookie').split(';')[0];token=setup.data.agentToken.token
  const canvas=async title=>(await call('/api/v1/canvases',{body:{title},bearer:token,expected:201})).data.canvasId
  const a=await canvas('Private A'),b=await canvas('Private B')
  const upload=async(name,bytes,type)=>{const f=new FormData();f.append('file',new Blob([bytes],{type}),name);f.append('name',name);f.append('type',type);f.append('canvasId',a);if(type.startsWith('image/')){f.append('w','100');f.append('h','80')}return(await call('/api/files',{body:f,expected:201})).data.asset}
  const doc=await upload('shared.md',Buffer.from('# Shared document'),'application/octet-stream')
  const image=await upload('shared.png',await sharp({create:{width:100,height:80,channels:3,background:'#4488cc'}}).png().toBuffer(),'image/png')
  await call('/api/actions',{body:{action:'setAssetProjects',ids:[doc.id,image.id],projectIds:[a,b]}})
  await call('/api/actions',{body:{action:'updateAsset',id:doc.id,patch:{tags:['概念','方案']}}})
  const updated=await call('/api/v1/assets/'+doc.id,{method:'PATCH',body:{projectIds:[a,b],tags:['概念','方案','复用']},bearer:token})
  assert.deepEqual(updated.data.asset.tags,['概念','方案','复用'])
  const invite=(await call('/api/invite')).data.code
  const viewer=await call('/api/register',{body:{username:'viewer',password:'lifecycle-test-password',name:'Viewer',inviteCode:invite},session:null})
  const viewerCookie=viewer.res.headers.get('set-cookie').split(';')[0]
  await call('/api/v1/canvases/'+b+'/members/'+viewer.data.meId,{method:'PUT',body:{role:'viewer'},bearer:token})
  const viewerState=(await call('/api/state',{session:viewerCookie})).data
  assert.ok(viewerState.assets.some(x=>x.id===doc.id));assert.deepEqual(viewerState.assets.find(x=>x.id===doc.id).projectIds,[a,b])
  const refs=(await call('/api/files/'+doc.id+'/references',{session:viewerCookie})).data
  assert.deepEqual(refs.canvases.map(c=>c.id),[b])
  await call('/api/actions',{session:viewerCookie,body:{action:'removeAssets',ids:[doc.id]},expected:403})
  const scoped=(await call('/api/tokens',{body:{name:'A only',canvasIds:[a],scopes:['assets:read','assets:write']},expected:201})).data
  await call('/api/v1/assets/'+doc.id,{method:'DELETE',bearer:scoped.token,expected:403})
  await call('/api/v1/assets/'+doc.id,{method:'PATCH',body:{projectIds:[a]},bearer:scoped.token,expected:403})
  let scene=(await call('/api/v1/canvases/'+a+'/scene',{bearer:token})).data
  const response=await fetch(origin+'/api/v1/canvases/'+a+'/changes',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({baseClock:scene.clock,operations:[{op:'insertDocument',assetId:doc.id},{op:'insertImage',assetId:image.id,x:300,y:0}]})})
  assert.equal(response.status,200);await response.json()
  const originalRecords=app.rooms.get(a).getCurrentSnapshot().documents.map(d=>d.state)
  assert.equal((await call('/api/files/'+doc.id+'/references')).data.canvasCount,1)
  await call('/api/actions',{body:{action:'deleteAssets',ids:[doc.id]},expected:409})
  await call('/api/actions',{body:{action:'removeAssets',ids:[doc.id,image.id]}})
  await call('/api/files/'+doc.id,{expected:410})
  assert.equal((await call('/api/v1/canvases/'+a+'/scene',{bearer:token})).data.elements.length,2)
  await call('/api/actions',{body:{action:'restoreAssets',ids:[doc.id,image.id]}})
  assert.equal(app.repo.get('assets',doc.id).trashed,undefined)
  await call('/api/actions',{body:{action:'removeAssets',ids:[doc.id,image.id]}})
  await app.close();app=createApplication({dataDir:dir});await start()
  assert.ok(app.repo.get('assets',doc.id).trashed)
  await call('/api/actions',{body:{action:'deleteAssets',ids:[doc.id,image.id]}})
  assert.equal((await call('/api/v1/canvases/'+a+'/scene',{bearer:token})).data.elements.length,0)
  for(const asset of [doc,image])assert.equal(existsSync(path.join(dir,'uploads',asset.id)),false)
  app.rooms.get(a).storage.transaction(txn=>{for(const record of originalRecords)txn.set(record.id,record)})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal((await call('/api/v1/canvases/'+a+'/scene',{bearer:token})).data.elements.length,0)
  assert.ok(app.repo.list('asset_tombstones').every(t=>!t.pending))
})
