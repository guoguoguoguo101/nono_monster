const prefix = 'asset:lotus/'
export const assetSource = id => prefix + id
export const assetIdFromSource = src => {
  if (typeof src !== 'string') return null
  if (src.startsWith(prefix)) return src.slice(prefix.length)
  if (src.startsWith('lotus-file:')) return src.slice(11) // Legacy browser format.
  return null
}
