export function fail(status, message, code) { throw Object.assign(new Error(message), { status, code }) }
export function text(value, label, max = 200, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) fail(400, `${label}格式不正确`)
  return value.trim()
}
export function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) fail(400, '无效的 ID')
  return value
}
export function number(value, label, min = -1e8, max = 1e8) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(400, `${label}格式不正确`)
  return value
}
export function boolean(value) {
  if (typeof value !== 'boolean') fail(400, '无效的布尔值')
  return value
}
export function strings(value, max = 50) {
  if (!Array.isArray(value) || value.length > max) fail(400, '列表格式不正确')
  return [...new Set(value.map(v => text(v, '列表项', 100)))]
}
