import COS from 'cos-nodejs-sdk-v5'
import { createHash, createHmac } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'

export function originalObjectKey(asset) {
  const extension = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp', 'application/pdf': '.pdf', 'model/gltf-binary': '.glb' }[asset.type] || '.bin'
  return `assets/${asset.id}/original${extension}`
}

export function createCosStorage(env = process.env) {
  if (!env.COS_BUCKET) return null
  const Bucket = env.COS_BUCKET, Region = env.COS_REGION
  if (!Region || !env.COS_SECRET_ID || !env.COS_SECRET_KEY) throw new Error('Incomplete COS configuration')
  const cos = new COS({ SecretId: env.COS_SECRET_ID, SecretKey: env.COS_SECRET_KEY, Timeout: 30000 })
  const base = { Bucket, Region }
  const sign = (Key, { method = 'GET', type = 'application/octet-stream', name = 'file', download = false, transform, expires = 300 } = {}) => {
    const Query = {
      'response-content-type': type,
      'response-content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      'response-cache-control': 'private, max-age=120',
      ...(transform ? { [transform]: '' } : {}),
    }
    return new Promise((resolve, reject) => cos.getObjectUrl({ ...base, Key, Method: method, Protocol: 'https:', Expires: expires, Query }, (error, data) => error ? reject(error) : resolve(data.Url)))
  }
  return {
    bucket: Bucket, region: Region, cos,
    postForm(Key, size, type, ttl = 1200) {
      const start = Math.floor(Date.now() / 1000) - 30, end = start + ttl
      const keyTime = `${start};${end}`
      const fields = { key: Key, 'Content-Type': type, 'Cache-Control': 'private, max-age=120', acl: 'private', success_action_status: '204', 'q-sign-algorithm': 'sha1', 'q-ak': env.COS_SECRET_ID }
      const policy = JSON.stringify({ expiration: new Date(end * 1000).toISOString(), conditions: [
        { bucket: Bucket }, ...Object.entries(fields).map(([k, v]) => ({ [k]: v })),
        { 'q-sign-time': keyTime }, ['content-length-range', size, size],
      ] })
      const signKey = createHmac('sha1', env.COS_SECRET_KEY).update(keyTime).digest('hex')
      fields.policy = Buffer.from(policy).toString('base64')
      fields['q-key-time'] = keyTime
      fields['q-signature'] = createHmac('sha1', signKey).update(createHash('sha1').update(policy).digest('hex')).digest('hex')
      return { url: `https://${Bucket}.cos.${Region}.myqcloud.com/`, fields, expiresAt: end * 1000 }
    },
    head: Key => cos.headObject({ ...base, Key }),
    async prefix(Key, length = 262144) {
      const result = await cos.getObject({ ...base, Key, Range: `bytes=0-${length - 1}` })
      return Buffer.isBuffer(result.Body) ? result.Body : Buffer.from(result.Body)
    },
    async copy(source, Key, etag, type) {
      return cos.putObjectCopy({ ...base, Key, CopySource: `${Bucket}.cos.${Region}.myqcloud.com/${source.split('/').map(encodeURIComponent).join('/')}`, CopySourceIfMatch: etag,
        MetadataDirective: 'Replaced', ContentType: type, CacheControl: 'private, max-age=120', ACL: 'private' })
    },
    async putFile(Key, filename, type = 'application/octet-stream') {
      return cos.putObject({ ...base, Key, Body: createReadStream(filename), ContentLength: statSync(filename).size, ContentType: type, CacheControl: 'private, max-age=120', ACL: 'private' })
    },
    async remove(keys) {
      if (!keys.length) return
      const result = await cos.deleteMultipleObject({ ...base, Objects: keys.map(Key => ({ Key })) })
      if (result.Error?.length) throw new Error('COS object deletion incomplete')
    },
    async signedUrl(key, options) { return sign(key, options) },
    async imageInfo(Key) {
      const result = await cos.getObject({ ...base, Key, QueryString: 'imageInfo' })
      return JSON.parse(Buffer.from(result.Body).toString())
    },
  }
}

export async function cloudAssetUrl(storage, asset, { variant = 'original', method = 'GET', download = false } = {}) {
  if (!storage || asset.storage?.provider !== 'cos') return null
  if (asset.storage.bucket !== storage.bucket || asset.storage.region !== storage.region) throw new Error('Asset belongs to another COS bucket')
  let key = asset.storage.key, type = asset.type, transform
  if (variant === 'thumbnail') {
    type = 'image/jpeg'
    if (asset.storage.thumbnailKey) key = asset.storage.thumbnailKey
    else if (asset.kind === 'image') transform = 'imageMogr2/auto-orient/thumbnail/640x640>/format/jpg/quality/78'
    else return null
  } else if (variant === 'preview') {
    type = asset.previewType || 'image/webp'
    if (asset.storage.previewKey) key = asset.storage.previewKey
    else if (asset.kind === 'image') transform = 'imageMogr2/auto-orient/thumbnail/1600x1600>/format/webp/quality/80'
    else return null
  }
  const safeInline = /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|video\/(mp4|webm|ogg)|model\/gltf-binary)$/.test(type)
  return storage.signedUrl(key, { method, type, name: asset.name, download: download || !safeInline, transform })
}
