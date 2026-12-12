export const uid = (p = '') => p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3)

export function fmtSize(n = 0) {
  if (n < 1024) return n + ' B'
  if (n < 1024 ** 2) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MB'
  return (n / 1024 ** 3).toFixed(2) + ' GB'
}

export function timeAgo(t) {
  const s = (Date.now() - t) / 1000
  if (s < 45) return '刚刚'
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前'
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前'
  if (s < 86400 * 7) return Math.floor(s / 86400) + ' 天前'
  return new Date(t).toLocaleDateString('zh-CN')
}

export const clock = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

export function dayLabel(t) {
  const d = new Date(t), n = new Date()
  if (d.toDateString() === n.toDateString()) return '今天'
  const y = new Date(n - 86400000)
  if (d.toDateString() === y.toDateString()) return '昨天'
  return d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
}

export const KINDS = {
  image: { label: '图片', color: '#ff8a5b' },
  pdf: { label: 'PDF', color: '#ff5e7a' },
  model: { label: '3D 模型', color: '#7aa2ff' },
  video: { label: '视频', color: '#b48cff' },
  doc: { label: '文档', color: '#6ee7b7' },
  other: { label: '其他', color: '#9a9cab' },
}

export function kindOf(file) {
  const n = (file.name || '').toLowerCase()
  const t = file.type || ''
  if (t.startsWith('image/') && !t.includes('photoshop')) return 'image'
  if (t === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  if (/\.(glb|gltf|fbx|obj|stl)$/.test(n)) return 'model'
  if (t.startsWith('video/')) return 'video'
  if (/\.(docx?|xlsx?|pptx?|txt|md|csv|key|pages|numbers)$/.test(n)) return 'doc'
  return 'other'
}

export const TAGS = ['设计', '流程', '素材', '想法', '建模']
export const TAG_COLORS = { 设计: '#ff8a5b', 流程: '#7aa2ff', 素材: '#6ee7b7', 想法: '#ffd166', 建模: '#b48cff' }

export const grad = ([a, b]) =>
  `radial-gradient(120% 90% at 15% 10%, hsl(${a} 90% 82%), transparent 62%),
   radial-gradient(110% 90% at 90% 95%, hsl(${b} 88% 80%), transparent 62%), #edf4ff`

export const hueOf = (s = '') => {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360
  return [h, (h + 70) % 360]
}

export function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
