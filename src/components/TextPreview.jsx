import React, { useEffect, useMemo, useState } from 'react'
import { fileUrl } from '../lib/files.js'
import { fmtSize } from '../lib/util.js'

const LIMIT = 1024 * 1024
export const isTextAsset = a => /\.(txt|md|markdown|log|json|jsonl|csv|tsv|ya?ml|xml|html?|css|scss|js|mjs|cjs|ts|tsx|jsx|py|java|c|cpp|h|go|rs|sh|bat|ps1|sql|ini|conf|toml|url|svg)$/i.test(a.name) || /(^|\/)\.env(\.|$)/i.test(a.name) || /^(text\/|application\/(json|xml))/.test(a.type)
function decode(bytes, encoding) {
  if (encoding !== 'auto') return new TextDecoder(encoding).decode(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }) }
  catch { return new TextDecoder('gb18030').decode(bytes) }
}
export default function TextPreview({ a }) {
  const [state, setState] = useState({}), [attempt, setAttempt] = useState(0), [encoding, setEncoding] = useState('auto')
  useEffect(() => {
    const controller = new AbortController()
    setState({}); setEncoding('auto')
    ;(async () => {
      const res = await fetch(fileUrl(a.id), { signal: controller.signal, credentials: 'same-origin', headers: a.size ? { Range: `bytes=0-${LIMIT - 1}` } : {} })
      if (!res.ok) throw new Error(res.status === 404 ? '文件已删除或没有查看权限' : '文本加载失败，请重试')
      const reader = res.body.getReader(), chunks = []; let length = 0
      try {
        while (length < LIMIT) {
          const { value, done } = await reader.read(); if (done) break
          const part = value.subarray(0, LIMIT - length); chunks.push(part); length += part.length
        }
        await reader.cancel()
      } finally { reader.releaseLock() }
      const bytes = new Uint8Array(length); let offset = 0
      for (const part of chunks) { bytes.set(part, offset); offset += part.length }
      if (!controller.signal.aborted) setState({ bytes })
    })().catch(error => { if (!controller.signal.aborted) setState({ error: error.message }) })
    return () => controller.abort()
  }, [a.id, attempt])
  const text = useMemo(() => state.bytes ? decode(state.bytes, encoding) : '', [state.bytes, encoding])
  return <div className="viewer text-preview">
    <div className="text-preview-toolbar"><b>文本预览</b><label>编码 <select aria-label="文本编码" value={encoding} onChange={e => setEncoding(e.target.value)}><option value="auto">自动识别</option><option value="utf-8">UTF-8</option><option value="gb18030">GB18030 / GBK</option><option value="utf-16le">UTF-16 LE</option></select></label></div>
    {a.size > LIMIT && <div className="text-preview-notice">已展示前 {fmtSize(LIMIT)}，完整内容可下载查看。</div>}
    {!state.bytes && !state.error && <div className="viewer-empty" role="status">正在读取文本…</div>}
    {state.error ? <div className="viewer-empty"><p>{state.error}</p><button className="btn" onClick={() => setAttempt(n => n + 1)}>重新加载</button></div> : state.bytes && <pre tabIndex={0} aria-label={a.name + ' 文本内容'}>{text || '（空文件）'}</pre>}
  </div>
}
