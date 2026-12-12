import React from 'react'
import { BaseBoxShapeUtil, HTMLContainer } from 'tldraw'
import { fileCardProps } from '../../shared/file-card.js'
import { KINDS, fmtSize } from '../lib/util.js'
import { useStore } from '../lib/store.js'
import { assetThumbnailUrl } from '../lib/files.js'
import { FileTrashState } from './AssetTrashState.jsx'
import { modelFormat } from '../../shared/model-formats.js'

function FileCardIcon({ assetId, kind }) {
  const state = useStore(), asset = state.assets.find(a => a.id === assetId)
  const poster = assetThumbnailUrl(asset)
  return poster ? <img src={poster} alt="" draggable={false} /> : kind === 'model' ? '🧊' : kind === 'pdf' ? 'PDF' : kind === 'video' ? '▶' : '📄'
}

/** 画布上的"文件卡片"：PDF / 3D 模型 / 文档等非图片文件。点击「预览」弹出大图预览。 */
export class FileCardUtil extends BaseBoxShapeUtil {
  static type = 'file-card'
  static props = fileCardProps

  getDefaultProps() {
    return { w: 260, h: 120, assetId: '', name: '文件', kind: 'other', size: 0 }
  }

  component(shape) {
    const { name, kind, size, assetId } = shape.props
    const displayKind = modelFormat(name) ? 'model' : kind
    const k = KINDS[displayKind] || KINDS.other
    const open = (e) => {
      e.stopPropagation()
      window.dispatchEvent(new CustomEvent('lotus:preview', { detail: { id: assetId } }))
    }
    return (
      <FileTrashState assetId={assetId}><HTMLContainer className="fc" style={{ '--k': k.color, pointerEvents: 'all' }}>
        <div className="fc-ico"><FileCardIcon assetId={assetId} kind={displayKind} /></div>
        <div className="fc-info">
          <b title={name}>{name}</b>
          <span>{k.label} · {fmtSize(size)}</span>
          <button onPointerDown={(e) => e.stopPropagation()} onClick={open}>预览</button>
        </div>
      </HTMLContainer></FileTrashState>
    )
  }

  getIndicatorPath(shape) {
    const path = new Path2D()
    path.roundRect(0, 0, shape.props.w, shape.props.h, 14)
    return path
  }

  toSvg(shape) {
    return <g><rect width={shape.props.w} height={shape.props.h} rx={14} fill="#fff" stroke="#c7d2e5" /><text x={16} y={40} fontSize={14} fill="#0f1c3f">{shape.props.name.slice(0, 28)}</text><text x={16} y={68} fontSize={12} fill="#5d6e91">{fmtSize(shape.props.size)}</text></g>
  }
}
