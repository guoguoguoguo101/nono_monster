import { useState } from 'react'
import { request, notifyError } from './api.js'
import { removeAssets } from './store.js'
import { usePageDialogs } from '../components/PageDialogs.jsx'

export function useAssetTrash() {
  const dialogs = usePageDialogs(), [busy, setBusy] = useState(false)
  const moveToTrash = async ids => {
    if (busy || !ids.length) return false
    setBusy(true)
    try {
      const refs = await request('/api/assets/references', { method: 'POST', body: { ids } })
      const detail = refs.hasReferences ? `这些素材正被 ${refs.canvasCount} 个画布、${refs.messageCount} 条聊天消息引用。仍可移入，画布与聊天会显示“素材在回收站”，恢复后继续使用。` : '移入后可从回收站恢复，原文件暂时保留。'
      if (!await dialogs.confirm({ title: `将 ${ids.length} 项素材移到回收站？`, description: detail, confirmText: '移到回收站', danger: true })) return false
      return !!await removeAssets(ids)
    } catch (error) { notifyError(error); return false }
    finally { setBusy(false) }
  }
  return { moveToTrash, busy }
}
