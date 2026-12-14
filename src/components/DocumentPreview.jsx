import React, { useEffect, useState } from 'react'
import { fileUrl } from '../lib/files.js'
import TextPreview from './TextPreview.jsx'

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const isWordAsset = asset => /\.docx$/i.test(asset.name) || asset.type === WORD_TYPE
export const isHtmlAsset = asset => /\.html?$/i.test(asset.name)

async function readFile(asset, limit, signal) {
  if (asset.size > limit) throw new Error('文件超过在线预览大小限制，可下载查看。')
  const response = await fetch(fileUrl(asset.id), { signal })
  if (!response.ok) throw new Error('文件加载失败，请重试。')
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > limit) throw new Error('文件超过在线预览大小限制，可下载查看。')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

function wordBlocks(parent) {
  const blocks = []
  for (const node of parent.children) {
    if (node.namespaceURI !== WORD) continue
    if (node.localName === 'p') {
      const value = Array.from(node.getElementsByTagNameNS(WORD, '*'), child => {
        if (child.localName === 't') return child.textContent
        if (child.localName === 'tab') return '\t'
        if (['br', 'cr'].includes(child.localName)) return '\n'
        return ''
      }).join('')
      blocks.push(<p key={blocks.length}>{value || '\u00a0'}</p>)
    }
    if (node.localName === 'tbl') {
      const rows = Array.from(node.children).filter(row => row.localName === 'tr')
      blocks.push(<table key={blocks.length}><tbody>{rows.map((row, i) => <tr key={i}>
        {Array.from(row.children).filter(cell => cell.localName === 'tc').map((cell, j) => <td key={j}>{wordBlocks(cell)}</td>)}
      </tr>)}</tbody></table>)
    }
  }
  return blocks
}

async function wordPreview(bytes) {
  const { unzipSync } = await import('fflate')
  const limit = 2 * 1024 * 1024
  const files = unzipSync(bytes, { filter: entry => entry.name === 'word/document.xml' && entry.originalSize <= limit })
  const xml = files['word/document.xml']
  if (!xml || xml.length > limit) throw new Error('无法读取 Word 正文，文档可能已加密、损坏或正文过大。')
  const document = new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml')
  const body = document.getElementsByTagNameNS(WORD, 'body')[0]
  if (!body) throw new Error('无法读取 Word 正文。')
  return wordBlocks(body)
}

async function htmlPreview(bytes) {
  const { default: sanitize } = await import('dompurify')
  const content = sanitize.sanitize(new TextDecoder().decode(bytes), {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['script', 'iframe', 'frame', 'object', 'embed', 'form', 'meta', 'base', 'link', 'svg', 'math'],
    FORBID_ATTR: ['href', 'action', 'formaction', 'ping', 'srcset'],
    RETURN_DOM: true,
  })
  const policy = content.ownerDocument.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"
  content.querySelector('head').prepend(policy)
  return '<!doctype html>' + content.outerHTML
}

export default function DocumentPreview({ asset, html = false }) {
  const [state, setState] = useState({})
  const [attempt, setAttempt] = useState(0)
  const [source, setSource] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    setState({})
    readFile(asset, (html ? 2 : 20) * 1024 * 1024, signal)
      .then(html ? htmlPreview : wordPreview)
      .then(content => { if (!controller.signal.aborted) setState({ content }) })
      .catch(error => {
        if (!controller.signal.aborted) setState({ error: signal.aborted ? '预览加载超时，请重试。' : error.message || '预览加载失败。' })
      })
    return () => controller.abort()
  }, [asset.id, asset.size, html, attempt])
  return <div className="viewer document-preview">
    <div className="text-preview-toolbar"><b>{html ? 'H5 页面预览' : 'Word 正文预览'}</b>{html ? <button className="btn sm" onClick={() => setSource(value => !value)}>{source ? '返回页面' : '查看源码'}</button> : <span>展示正文和表格</span>}</div>
    {source ? <TextPreview a={asset} /> : state.error ? <div className="viewer-empty"><p>{state.error}</p><button className="btn" onClick={() => setAttempt(value => value + 1)}>重新加载</button></div>
      : state.content === undefined ? <div className="viewer-empty" role="status">正在加载预览…</div>
      : html ? <iframe sandbox="" title={asset.name} srcDoc={state.content} />
      : <article tabIndex={0} aria-label={asset.name + ' 正文'}>{state.content.length ? state.content : '（无正文）'}</article>}
  </div>
}
