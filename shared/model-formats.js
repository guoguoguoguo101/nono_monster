export const MODEL_FORMATS = ['glb', 'fbx', 'obj', 'stl']
export const ALTERNATE_MODEL_PREVIEW_MAX_BYTES = 32 * 1024 * 1024
export function modelFormat(name) {
  const extension = String(name || '').split('.').pop().toLowerCase()
  return MODEL_FORMATS.includes(extension) ? extension : null
}
export function asModelAsset(asset) {
  return asset && modelFormat(asset.name) && !['image', 'pdf', 'video', 'model'].includes(asset.kind) ? { ...asset, kind: 'model' } : asset
}
