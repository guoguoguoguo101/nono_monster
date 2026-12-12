export function assetProjectIds(asset) {
  return [...new Set(Array.isArray(asset?.projectIds) ? asset.projectIds : asset?.canvasId ? [asset.canvasId] : [])]
}
