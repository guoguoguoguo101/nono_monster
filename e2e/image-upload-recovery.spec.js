import { test,expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../server/app.js'

test('JPEG upload bypasses browser pixel decoding; bounded header reads and cancel never block the queue',async({browser})=>{
  test.setTimeout(90000)
  const root=path.resolve('.test-data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,'image-recovery-')),app=createApplication({dataDir:dir})
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const origin='http://127.0.0.1:'+app.server.address().port
  const context=await browser.newContext(),page=await context.newPage()
  const posted=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.startsWith('/api/files'))posted.push(new URL(r.url()).pathname)})
  await page.addInitScript(()=>{
    const NativeImage=window.Image
    window.Image=class extends NativeImage{set src(value){if(!String(value).startsWith('blob:'))super.src=value}get src(){return super.src}}
    window.createImageBitmap=()=>new Promise(()=>{})
    const read=FileReader.prototype.readAsArrayBuffer
    FileReader.prototype.readAsArrayBuffer=function(blob){if(!window.__stallFileReads)return read.call(this,blob)}
  })
  try{
    await context.request.post(origin+'/api/setup',{data:{username:'owner',password:'jpeg-recovery-password',name:'设计师'}})
    await page.goto(origin+'/#/assets')
    const choose=async files=>{const c=page.waitForEvent('filechooser');await page.getByRole('button',{name:'上传文件',exact:true}).click();await(await c).setFiles(files)}
    const jpeg=await sharp({create:{width:1600,height:900,channels:3,background:'#2966ac'}}).jpeg({progressive:true}).toBuffer()
    const rotated=await sharp({create:{width:1200,height:800,channels:3,background:'#ac6629'}}).toColourspace('cmyk').withMetadata({orientation:6}).jpeg().toBuffer()
    await choose([{name:'our-focus.jpg',mimeType:'image/jpeg',buffer:jpeg},{name:'our-bufen.jpg',mimeType:'image/jpeg',buffer:rotated}])
    for(const name of ['our-focus.jpg','our-bufen.jpg'])await expect(page.locator('.upload-row[data-upload-name="'+name+'"]')).toHaveClass(/complete/,{timeout:30000})
    const state=await(await context.request.get(origin+'/api/state')).json(),first=state.assets.find(a=>a.name==='our-focus.jpg'),second=state.assets.find(a=>a.name==='our-bufen.jpg')
    expect([first.w,first.h]).toEqual([1600,900]);expect([second.w,second.h]).toEqual([800,1200]);for(const a of [first,second]){expect(a.thumbAt).toBeTruthy();expect(a.previewAt).toBeTruthy()}
    expect(posted).toEqual(['/api/files','/api/files'])
    await page.evaluate(()=>window.__stallFileReads=true)
    await choose({name:'读取卡住.jpg',mimeType:'image/jpeg',buffer:jpeg})
    const stuck=page.locator('.upload-row[data-upload-name="读取卡住.jpg"]');await expect(stuck).toHaveClass(/preparing/)
    await choose({name:'后续文件.txt',mimeType:'text/plain',buffer:Buffer.from('still works')})
    await stuck.getByRole('button',{name:'取消',exact:true}).click()
    await expect(page.locator('.upload-row[data-upload-name="后续文件.txt"]')).toHaveClass(/complete/,{timeout:10000})
    await choose({name:'超时读取.jpg',mimeType:'image/jpeg',buffer:jpeg})
    const timeout=page.locator('.upload-row[data-upload-name="超时读取.jpg"]');await expect(timeout).toHaveClass(/error/,{timeout:10000});await expect(timeout).toContainText('读取本地文件超时');await timeout.getByRole('button',{name:'取消',exact:true}).click()
    await page.evaluate(()=>window.__stallFileReads=false)
    const before=posted.length
    await choose({name:'损坏图片.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not an image')})
    const invalid=page.locator('.upload-row[data-upload-name="损坏图片.jpg"]');await expect(invalid).toHaveClass(/error/);await expect(invalid).toContainText('图片文件头与格式不符');expect(posted.length).toBe(before);await invalid.getByRole('button',{name:'取消',exact:true}).click()
  }finally{await context.close();await app.close();rmSync(dir,{recursive:true,force:true})}
})
