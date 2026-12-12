import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../server/app.js'

test('upload size preflight, byte progress, queue, retry/cancel and canvas drop share one panel',async({browser})=>{
  test.setTimeout(120000)
  const root=path.resolve('.test-data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,'upload-progress-'))
  const app=createApplication({dataDir:dir,maxUploadBytes:1024*1024})
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const origin='http://127.0.0.1:'+app.server.address().port
  const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  try{
    const owner=await(await context.request.post(origin+'/api/setup',{data:{username:'owner',password:'upload-progress-password',name:'设计师'}})).json()
    const canvasId=(await(await context.request.post(origin+'/api/actions',{data:{action:'createCanvas',title:'进度验证画布'}})).json()).result
    await page.goto(origin+'/#/assets')
    let posts=0,failNext=false
    await page.route('**/api/files',async route=>{if(route.request().method()==='POST'){posts++;if(failNext){failNext=false;await route.abort('internetdisconnected');return}}await route.continue()})
    const choose=async files=>{const chooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'上传文件',exact:true}).click();await(await chooser).setFiles(files)}
    await choose({name:'超限文件.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(1024*1024+1)})
    await expect(page.locator('.toast')).toContainText('超过 1 MB 上限，未上传')
    expect(posts).toBe(0);await expect(page.getByRole('region',{name:'文件上传进度'})).toHaveCount(0)
    const cdp=await context.newCDPSession(page);await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:10,downloadThroughput:1024*1024,uploadThroughput:64*1024})
    failNext=true
    await choose([{name:'重试验证.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(256*1024,1)},{name:'队列验证.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(256*1024,2)}])
    const retry=page.locator('.upload-row[data-upload-name="重试验证.bin"]'),queued=page.locator('.upload-row[data-upload-name="队列验证.bin"]')
    await expect(retry).toHaveClass(/error/)
    await expect(queued).toHaveClass(/uploading/)
    await expect.poll(()=>queued.getByRole('progressbar').getAttribute('aria-valuenow')).not.toBe('0')
    await expect(queued).toContainText('/s')
    await page.screenshot({path:'../outputs/upload-progress-local.png',fullPage:true})
    await retry.getByRole('button',{name:'重试',exact:true}).click()
    await expect(queued).toHaveClass(/complete/,{timeout:30000});await expect(retry).toHaveClass(/complete/,{timeout:30000})
    expect(posts).toBe(3)
    const cancelName='取消验证.bin';await choose({name:cancelName,mimeType:'application/octet-stream',buffer:Buffer.alloc(800*1024,3)})
    const cancel=page.locator('.upload-row[data-upload-name="'+cancelName+'"]');await expect(cancel).toHaveClass(/uploading/)
    await cancel.getByRole('button',{name:'取消',exact:true}).click();await expect(cancel).toHaveClass(/cancelled/)
    const state=await(await context.request.get(origin+'/api/state')).json();expect(state.assets.some(a=>a.name===cancelName)).toBe(false)
    await page.goto(origin+'/#/c/'+canvasId);await expect(page.getByText('● 同步已连接')).toBeVisible()
    await page.getByTestId('canvas').dispatchEvent('drop',await page.evaluateHandle(()=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(256*1024)],'画布拖入验证.bin',{type:'application/octet-stream'}));return{dataTransfer:transfer}}))
    const canvasTask=page.locator('.upload-row[data-upload-name="画布拖入验证.bin"]')
    await expect(canvasTask).toContainText('画布 · 进度验证画布');await expect(canvasTask).toHaveClass(/complete/,{timeout:30000})
    await expect(page.getByTestId('canvas').getByText('画布拖入验证.bin',{exact:true})).toBeVisible()
    const scene=await(await context.request.get(origin+'/api/v1/canvases/'+canvasId+'/scene',{headers:{Authorization:'Bearer '+owner.agentToken.token}})).json();expect(scene.elements).toHaveLength(1)
    expect(errors).toEqual([])
  }finally{await context.close();await app.close();rmSync(dir,{recursive:true,force:true})}
})
