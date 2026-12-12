import { test,expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../server/app.js'
import { objFixture,stlFixture,binaryStlFixture,asciiFbxFixture,binaryFbxFixture } from './fixtures/multi-models.js'

test.use({launchOptions:{args:['--enable-unsafe-swiftshader']}})
test('OBJ, ASCII/binary STL and FBX render, orbit and save nonblank posters; legacy files, cache, failures and external texture isolation',async({browser})=>{
  test.setTimeout(150000)
  const root=path.resolve('.test-data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,'multi-model-')),app=createApplication({dataDir:dir})
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const origin='http://127.0.0.1:'+app.server.address().port
  const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage(),errors=[],external=[],transfers=[]
  await page.addInitScript(()=>{window.__modelBlobUrls=new Set();const create=URL.createObjectURL,revoke=URL.revokeObjectURL;URL.createObjectURL=blob=>{const url=create.call(URL,blob);window.__modelBlobUrls.add(url);return url};URL.revokeObjectURL=url=>{window.__modelBlobUrls.delete(url);return revoke.call(URL,url)}})
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{const url=r.url();if(/^https?:/.test(url)&&!url.startsWith(origin+'/'))external.push(url);if(/^\/api\/files\/f_[^/]+$/.test(new URL(url).pathname))transfers.push({method:r.method(),url})})
  try{
    await context.request.post(origin+'/api/setup',{data:{username:'owner',password:'multi-model-test-password',name:'模型设计师'}})
    const texture=await sharp({create:{width:2,height:2,channels:3,background:'#ee3311'}}).png().toBuffer()
    const fixtures=[['triangle.obj',objFixture(),'obj'],['ascii.stl',stlFixture(),'stl'],['binary.stl',binaryStlFixture(),'stl'],['ascii.fbx',asciiFbxFixture(),'fbx'],['external.fbx',asciiFbxFixture({externalTexture:true}),'fbx'],['embedded-ascii.fbx',asciiFbxFixture({embeddedTexture:texture}),'fbx'],['embedded-binary.fbx',binaryFbxFixture({embeddedTexture:texture}),'fbx'],['binary.fbx',binaryFbxFixture(),'fbx']]
    const assets=[]
    for(const[name,bytes,format]of fixtures){
      const response=await context.request.post(origin+'/api/files',{multipart:{name,type:'application/octet-stream',file:{name,mimeType:'application/octet-stream',buffer:bytes}}});expect(response.status()).toBe(201)
      const asset=(await response.json()).asset;assets.push({...asset,format})
      // Simulate pre-existing ordinary files; preview discovery must not need a migration.
      app.repo.db.prepare('UPDATE records SET json=json_set(json,?,?) WHERE collection=? AND id=?').run('$.kind','other','assets',asset.id)
      expect((await(await context.request.get(origin+'/api/state')).json()).assets.find(a=>a.id===asset.id).kind).toBe('model')
      expect(await(await context.request.get(origin+'/api/files/'+asset.id)).body()).toEqual(bytes)
    }
    await page.goto(origin+'/#/assets');await expect(page.locator('.chip',{hasText:'3D 模型'})).toContainText('8')
    for(const asset of assets){
      await page.locator('.acard').filter({has:page.getByText(asset.name,{exact:true})}).click()
      const preview=page.locator('.model-preview');await expect(preview).toHaveAttribute('data-format',asset.format);await expect(preview).toHaveAttribute('data-phase','ready',{timeout:30000})
      if(asset.name==='external.fbx')await expect(preview.getByRole('note')).toContainText('单独的贴图')
      await expect.poll(async()=>{const state=await(await context.request.get(origin+'/api/state')).json();return !!state.assets.find(a=>a.id===asset.id)?.thumbAt}).toBe(true)
      const poster=await context.request.get(origin+'/api/files/'+asset.id+'/thumbnail');expect(poster.status()).toBe(200);expect((await sharp(await poster.body()).stats()).channels.some(c=>c.stdev>1)).toBe(true)
      if(asset.name.startsWith('embedded-')){
        await expect(preview.getByRole('note')).toHaveCount(0)
        const {data,info}=await sharp(await poster.body()).raw().toBuffer({resolveWithObject:true});let red=0;for(let i=0;i<data.length;i+=info.channels)if(data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4)red++;expect(red).toBeGreaterThan(100)
      }
      const canvas=preview.locator('canvas'),before=await canvas.evaluate(c=>c.toDataURL()),bounds=await canvas.boundingBox()
      await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.55);await page.mouse.down();await page.mouse.move(bounds.x+bounds.width*.5+90,bounds.y+bounds.height*.55+30,{steps:8});await page.mouse.up()
      expect(await canvas.evaluate(c=>c.toDataURL())).not.toBe(before)
      await preview.getByRole('button',{name:'重新生成预览图',exact:true}).click();await expect(preview.getByText('预览图已更新',{exact:true})).toBeVisible()
      await page.screenshot({path:'../outputs/preview-'+asset.name+'.png',fullPage:true})
      await page.locator('.pv-head .icon-btn').click()
      expect(await page.evaluate(()=>window.__modelBlobUrls.size)).toBe(0)
    }
    const cached=assets.at(-1),before=transfers.length
    await page.locator('.acard').filter({has:page.getByText(cached.name,{exact:true})}).click();await expect(page.locator('.model-preview')).toHaveAttribute('data-phase','ready')
    expect(transfers.slice(before).some(t=>t.method==='HEAD'&&t.url.endsWith(cached.id))).toBe(true);expect(transfers.slice(before).some(t=>t.method==='GET'&&t.url.endsWith(cached.id))).toBe(false)
    await page.locator('.pv-head .icon-btn').click()
    for(const name of ['invalid.obj','invalid.fbx']){
      const invalid=await context.request.post(origin+'/api/files',{multipart:{name,file:{name,mimeType:'application/octet-stream',buffer:Buffer.from('no geometry')}}});expect(invalid.status()).toBe(201)
    }
    const largeResponse=await context.request.post(origin+'/api/files',{multipart:{name:'large-preview.stl',file:{name:'large-preview.stl',mimeType:'application/octet-stream',buffer:binaryStlFixture()}}}),large=(await largeResponse.json()).asset
    app.repo.put('assets',{...large,size:32*1024*1024+1})
    await page.reload()
    for(const name of ['invalid.obj','invalid.fbx']){
      await page.locator('.acard',{hasText:name}).click();await expect(page.locator('.model-preview')).toHaveAttribute('data-phase','error');await expect(page.getByRole('button',{name:'重新加载',exact:true})).toBeVisible()
      if(name.endsWith('.fbx'))await expect(page.locator('.model-preview')).toContainText('模型加载或解析失败')
      await page.locator('.pv-head .icon-btn').click()
    }
    const beforeLarge=transfers.length
    await page.locator('.acard',{hasText:large.name}).click();await expect(page.locator('.model-preview')).toHaveAttribute('data-phase','error');await expect(page.locator('.model-preview')).toContainText('32 MB')
    expect(transfers.slice(beforeLarge).some(t=>t.url.endsWith(large.id))).toBe(false)
    expect(external).toEqual([]);expect(errors).toEqual([])
  }finally{await context.close();await app.close();rmSync(dir,{recursive:true,force:true})}
})
