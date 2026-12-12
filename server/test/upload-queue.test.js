import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as nextTick } from 'node:timers/promises'
import { enqueueUpload,cancelUpload,retryUpload,resetUploads,getUploads } from '../../src/lib/upload-queue.js'

test('cancelling an unresponsive preparation releases the next queued upload',async()=>{
  resetUploads()
  const stuck=enqueueUpload({name:'stuck.jpg',total:50,run:()=>new Promise(()=>{})})
  const rejected=assert.rejects(stuck,{name:'AbortError'})
  const next=enqueueUpload({name:'next.txt',total:1,run:async()=>({id:'next'})})
  const id=getUploads()[0].id
  cancelUpload(id)
  await rejected
  assert.deepEqual(await Promise.race([next,new Promise((_,reject)=>setTimeout(()=>reject(Error('Queue remained blocked')),500))]),{id:'next'})
  resetUploads()
})

test('failed uploads allow following files to finish, and retry resolves the original caller',async()=>{
  let attempts=0
  const first=enqueueUpload({name:'retry.txt',total:1,run:async()=>{if(++attempts===1)throw Error('offline');return{id:'retried'}}})
  const next=enqueueUpload({name:'next.txt',total:1,run:async()=>({id:'next'})})
  await next;await nextTick()
  const failed=getUploads().find(task=>task.name==='retry.txt');assert.equal(failed.phase,'error')
  retryUpload(failed.id);assert.deepEqual(await first,{id:'retried'});assert.equal(attempts,2)
  resetUploads()
})
