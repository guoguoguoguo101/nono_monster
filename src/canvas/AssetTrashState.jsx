import React from 'react'
import { HTMLContainer, ImageShapeUtil } from 'tldraw'
import { useStore, getState } from '../lib/store.js'
import { assetIdFromSource } from '../../shared/assets.js'

function Placeholder({ asset }) {
  return <HTMLContainer className="canvas-asset-trashed"><b>素材在回收站</b><span>{asset.name}</span><button onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();window.dispatchEvent(new CustomEvent('lotus:preview',{detail:{id:asset.id}}))}}>查看 / 恢复</button></HTMLContainer>
}
export function FileTrashState({ assetId, children }) {
  const state = useStore(), asset = state.assets.find(a=>a.id===assetId)
  return asset?.trashed ? <Placeholder asset={asset}/> : children
}
function ImageTrashState({ editor, shape, children }) {
  const record = editor.getAsset(shape.props.assetId), id = assetIdFromSource(record?.props.src)
  return <FileTrashState assetId={id}>{children}</FileTrashState>
}
export class AssetImageShapeUtil extends ImageShapeUtil {
  component(shape) { return <ImageTrashState editor={this.editor} shape={shape}>{super.component(shape)}</ImageTrashState> }
  canEditInReadonly(shape) {
    return this.getPreviewAsset(shape) !== undefined
  }
  onDoubleClick(shape) {
    const asset = this.getPreviewAsset(shape)
    if (!asset) return
    window.dispatchEvent(new CustomEvent('lotus:preview', { detail: { id: asset.id } }))
    // Consume tldraw's double click without changing shape properties or entering crop mode.
    return { id: shape.id, type: shape.type }
  }
  getPreviewAsset(shape) {
    const record = this.editor.getAsset(shape.props.assetId)
    const id = assetIdFromSource(record?.props.src)
    return getState().assets.find(asset => asset.id === id && asset.kind === 'image')
  }
  toSvg(shape, ctx) {
    const record = this.editor.getAsset(shape.props.assetId), id = assetIdFromSource(record?.props.src), asset = getState().assets.find(a=>a.id===id)
    return asset?.trashed ? <g><rect width={shape.props.w} height={shape.props.h} fill="#f4f6fb" stroke="#a7b4cc"/><text x={14} y={30} fontSize={14}>素材在回收站</text></g> : super.toSvg(shape,ctx)
  }
}
