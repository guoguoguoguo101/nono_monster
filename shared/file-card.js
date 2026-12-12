import { T } from '@tldraw/validate'

// Both ends must use the same custom-shape schema.
export const fileCardProps = {
  w: T.positiveNumber, h: T.positiveNumber, assetId: T.string,
  name: T.string, kind: T.string, size: T.number,
}
