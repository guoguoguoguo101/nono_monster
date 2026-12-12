import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../server/app.js'

test.use({actionTimeout:15000})
test('page dialogs, multi-project tags, jump to canvas, live trash placeholders, restore and permanent removal',async({browser})=>{
  test.setTimeout(120000)
  const root=path.resolve('.test-data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,'trash-browser-')),app=createApplication({dataDir:dir})
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const origin='http://127.0.0.1:'+app.server.address().port
  const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage(),watch=await context.newPage(),errors=[]
  for(const tab of [page,watch]){tab.on('pageerror',e=>errors.push(e.message));tab.on('dialog',d=>{errors.push('Unexpected native dialog');d.dismiss()})}
  try{
    const owner=await(await context.request.post(origin+'/api/setup',{data:{username:'owner',password:'trash-browser-password',name:'设计师'}})).json(),token=owner.agentToken.token
    const create=async title=>(await(await context.request.post(origin+'/api/actions',{data:{action:'createCanvas',title}})).json()).result
    const a=await create('项目 A'),b=await create('项目 B')
    const upload=async(name,buffer,type)=>{const res=await context.request.post(origin+'/api/files',{multipart:{name,type,canvasId:a,...(type.startsWith('image/')?{w:'300',h:'240'}:{}),file:{name,mimeType:type,buffer}}});expect(res.status()).toBe(201);return(await res.json()).asset}
    const doc=await upload('跨项目设计说明.md',Buffer.from('# Design'),'application/octet-stream')
    const image=await upload('跨项目图片.png',await sharp({create:{width:300,height:240,channels:3,background:'#5577bb'}}).png().toBuffer(),'image/png')
    await page.goto(origin+'/#/assets')
    await page.locator('.acard',{hasText:doc.name}).locator('.ainfo b').click()
    await page.getByRole('button',{name:'管理项目标签',exact:true}).click()
    const projectDialog=page.getByRole('dialog',{name:'关联多个项目',exact:true})
    await projectDialog.getByLabel('项目 B',{exact:true}).check()
    await projectDialog.getByRole('button',{name:'保存项目标签',exact:true}).click()
    await expect(projectDialog).toHaveCount(0)
    await expect.poll(()=>app.repo.get('assets',doc.id).projectIds).toEqual([a,b])
    const tags=page.getByPlaceholder('+ 多个标签可用逗号分隔');await tags.fill('评审,灯光');await tags.press('Enter')
    await expect.poll(()=>app.repo.get('assets',doc.id).tags).toEqual(['评审','灯光'])
    await page.getByRole('button',{name:'关闭文件预览',exact:true}).click()
    await context.request.post(origin+'/api/actions',{data:{action:'setAssetProjects',ids:[image.id],projectIds:[a,b]}})
    await page.getByLabel('所属项目',{exact:true}).selectOption(b)
    await expect(page.locator('.acard')).toHaveCount(2)
    const scene=await(await context.request.get(origin+'/api/v1/canvases/'+a+'/scene',{headers:{Authorization:'Bearer '+token}})).json()
    const inserted=await context.request.post(origin+'/api/v1/canvases/'+a+'/changes',{headers:{Authorization:'Bearer '+token,'Idempotency-Key':randomUUID()},data:{baseClock:scene.clock,operations:[{op:'insertDocument',assetId:doc.id,x:0,y:0},{op:'insertImage',assetId:image.id,x:350,y:0}]}})
    expect(inserted.status()).toBe(200)
    await page.locator('.acard',{hasText:doc.name}).locator('.ainfo b').click()
    await page.getByRole('button',{name:'定位到画布：项目 A',exact:true}).click()
    await expect(page).toHaveURL(new RegExp('/c/'+a+'\\?asset='+doc.id+'$'))
    await expect(page.getByText('● 同步已连接')).toBeVisible()
    await watch.goto(origin+'/#/c/'+a);await expect(watch.getByText('● 同步已连接')).toBeVisible()
    await watch.getByRole('button',{name:'查看全图',exact:true}).click()
    await page.goto(origin+'/#/assets');await page.getByRole('button',{name:'批量管理',exact:true}).click()
    await page.getByRole('checkbox',{name:'选择素材 '+doc.name,exact:true}).click();await page.getByRole('checkbox',{name:'选择素材 '+image.name,exact:true}).click()
    await page.getByRole('button',{name:'移到回收站（2）',exact:true}).click()
    const dialog=page.getByRole('alertdialog')
    await expect(dialog).toContainText('1 个画布')
    await page.screenshot({path:'../outputs/asset-trash-confirm-local.png',fullPage:true,animations:'disabled'})
    await dialog.getByRole('button',{name:'移到回收站',exact:true}).click()
    await expect(page.locator('.acard')).toHaveCount(0)
    await expect(watch.locator('.canvas-asset-trashed')).toHaveCount(2)
    await watch.screenshot({path:'../outputs/canvas-assets-trashed-local.png',fullPage:true,animations:'disabled'})
    await page.getByRole('link',{name:'回收站',exact:true}).click()
    await expect(page.locator('.trash-asset')).toHaveCount(2)
    await page.screenshot({path:'../outputs/asset-trash-list-local.png',fullPage:true,animations:'disabled'})
    for(const asset of [doc,image])await page.locator('.trash-asset',{hasText:asset.name}).getByRole('button',{name:'恢复',exact:true}).click()
    await expect(watch.locator('.canvas-asset-trashed')).toHaveCount(0)
    await expect(watch.locator('.fc-info b',{hasText:doc.name})).toBeVisible()
    await context.request.post(origin+'/api/actions',{data:{action:'removeAssets',ids:[doc.id,image.id]}})
    for(const asset of [doc,image]){
      await page.locator('.trash-asset',{hasText:asset.name}).getByRole('button',{name:'永久删除',exact:true}).click()
      await page.getByRole('alertdialog').getByRole('button',{name:'永久删除',exact:true}).click()
      await expect(page.locator('.trash-asset',{hasText:asset.name})).toHaveCount(0)
    }
    await expect(watch.locator('.canvas-asset-trashed')).toHaveCount(0)
    await expect(watch.locator('.fc-info b')).toHaveCount(0)
    await expect(watch.locator('img.tl-image')).toHaveCount(0)
    expect(errors).toEqual([])
  }finally{await context.close();await app.close();rmSync(dir,{recursive:true,force:true})}
})
