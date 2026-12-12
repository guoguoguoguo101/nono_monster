export function validateProject(value, { local = false } = {}) {
  const invalid = message => { throw Object.assign(new Error(message), { status: 400, code: 'INVALID_MANIFEST' }) }
  const key = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v) && !['__proto__','prototype','constructor'].includes(v)
  const label = v => typeof v === 'string' && !!v.trim() && v.length <= 240
  const fields = (object, allowed) => { if (!object || typeof object !== 'object' || Array.isArray(object) || Object.keys(object).some(k => !allowed.includes(k))) invalid('清单含有不支持的字段') }
  fields(value, ['schemaVersion','project','sections','items','layout'])
  if (!value || value.schemaVersion !== 1 || !key(value.project?.key) || !label(value.project?.title)) invalid('清单需要 schemaVersion=1 和有效的 project.key/title')
  fields(value.project, ['key','title','phase'])
  if (value.project.phase !== undefined && !['concept','prototype','engineering'].includes(value.project.phase)) invalid('project.phase 必须为 concept、prototype 或 engineering')
  if (!Array.isArray(value.sections) || !value.sections.length || value.sections.length > 20 || value.sections.some(s => !s || !key(s.key) || !label(s.title))) invalid('sections 必须包含 1–20 个有效分区')
  const sections = new Set(value.sections.map(s => s.key))
  for (const section of value.sections) fields(section, ['key','title'])
  if (sections.size !== value.sections.length) invalid('分区 key 不能重复')
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > 200) invalid('items 必须包含 1–200 个条目')
  const items = new Set()
  for (const item of value.items) {
    fields(item, ['key','kind','sectionKey','title','body', ...(local ? ['path'] : [])])
    if (!item || !key(item.key) || items.has(item.key) || !sections.has(item.sectionKey) || !label(item.title) || !['note', 'image', 'document'].includes(item.kind)) invalid('条目 key、分区、标题或类型无效')
    items.add(item.key)
    if (item.kind === 'note' && (typeof item.body !== 'string' || item.body.length > 10000)) invalid('说明文字须在 10000 字以内')
    if (local && item.kind !== 'note' && (typeof item.path !== 'string' || !item.path || item.path.includes('\0'))) invalid('文件条目需要本地 path')
    if (!local && Object.hasOwn(item, 'path')) invalid('提交远端清单前必须移除本地 path')
  }
  if (value.layout) fields(value.layout, ['mode','preserveExistingPositions'])
  if (value.layout?.preserveExistingPositions === false) invalid('首版始终保留已有排版；需要调整请提交 moveShape/resizeShape')
  return value
}
