import { fail, id } from './validation.js'
import { assetProjectIds } from '../shared/asset-projects.js'

const admin = user => user?.account_role === 'admin'
export function canCanvas(user, canvas, write = false) {
  if (!user || !canvas) return false
  if (admin(user) || canvas.author === user.id || canvas.visibility !== 'private') return true
  const role = canvas.collaborators?.[user.id]
  return write ? role === 'editor' : role === 'editor' || role === 'viewer'
}
export function requireCanvas(repo, user, key, write = false, includeTrash = false) {
  key = id(key)
  const canvas = repo.get('canvases', key)
  if (!canvas || !canCanvas(user, canvas, write)) fail(404, '画布不存在或没有权限')
  if (!includeTrash && canvas.trashed) fail(409, '画布已在回收站中')
  return canvas
}
export function canAsset(repo, user, asset) {
  if (!user || !asset) return false
  if (admin(user) || asset.uploader === user.id) return true
  if (assetProjectIds(asset).length) return assetProjectIds(asset).some(key => canCanvas(user, repo.get('canvases', key)))
  return asset.visibility !== 'private'
}
export function requireAsset(repo, user, key, includeTrash = false) {
  key = id(key)
  const asset = repo.get('assets', key)
  if (!canAsset(repo, user, asset)) fail(404, '素材不存在或没有权限')
  if (asset.trashed && !includeTrash) fail(410, '素材已在回收站，请先恢复', 'ASSET_TRASHED')
  return asset
}
export function requireOwner(user, canvas) {
  if (!admin(user) && canvas.author !== user.id) fail(403, '仅画布所有者或管理员可以操作')
}
