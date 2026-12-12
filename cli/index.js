#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs'
import { readFile, writeFile, mkdir, stat, realpath, rename, chmod, rm, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createInterface } from 'node:readline/promises'
import { validateProject } from './project.js'

const cliError = (message, code = 'INVALID_ARGUMENT') => Object.assign(new Error(message), { code })
const args = process.argv.slice(2), flags = {}, positionals = []
const booleanFlags = new Set(['json','help','force','cascade','trash','token-stdin'])
const valueFlags = new Set(['server','config','out','canvas','project','file','title','desc','visibility','name','idempotency-key','root','role','q','projects','tags'])
let jsonOutput = args.includes('--json')
const configPath = () => path.resolve(flags.config || process.env.NONOMONSTER_CONFIG || path.join(homedir(), '.config', 'nonomonster', 'config.json'))
let config = {}
const output = value => process.stdout.write(JSON.stringify(value, null, jsonOutput ? 0 : 2) + '\n')
const help = `Nonomonster CLI 0.1.0 (Node.js >=24.14)
auth login --server URL [--token-stdin] | auth whoami | auth logout
canvas list [--q NAME] [--trash]
canvas create --title NAME [--desc TEXT] [--visibility private|team]
canvas get ID | canvas inspect ID [--project KEY] | canvas pull ID --out FILE
canvas update ID --title NAME [--desc TEXT]
canvas trash ID | canvas restore ID | canvas delete ID
canvas members ID | canvas share ID USER_ID --role viewer|editor | canvas unshare ID USER_ID
canvas apply ID --file changes.json [--idempotency-key KEY]
asset list [--canvas ID] | asset upload FILE [--canvas ID]
asset get ID | asset download ID --out FILE | asset delete ID (move to trash)
asset restore ID | asset purge ID (permanent, trash required)
asset update ID [--name NAME] [--projects ID1,ID2] [--tags TAG1,TAG2]
project init DIR [--title NAME] | project validate MANIFEST [--root DIR]
project plan MANIFEST --canvas ID | project push MANIFEST --canvas ID
project pull --canvas ID --project KEY --out DIR
history list --canvas ID | history get CHANGE_ID --canvas ID
history revert CHANGE_ID --canvas ID
All commands support --json. NONOMONSTER_SERVER / NONOMONSTER_TOKEN can provide credentials.
Only HTTPS is allowed except localhost. Token is never accepted as a command-line argument.
Use the server's /agent-guide.md for API and workflow documentation.`

function serverUrl(value) {
  let url
  try { url = new URL(value) } catch { throw cliError('请设置 --server 或 NONOMONSTER_SERVER', 'AUTH_REQUIRED') }
  if (url.username || url.password || url.search || url.hash || !['','/'].includes(url.pathname)) throw cliError('服务地址应只包含协议、域名和端口')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw cliError('Token 只能发送到 HTTPS 服务；本机开发可使用 HTTP', 'HTTPS_REQUIRED')
  return url.origin
}
async function request(route, { method = 'GET', body, idem, binary = false, token } = {}) {
  const server = serverUrl(flags.server || process.env.NONOMONSTER_SERVER || config.server)
  const credential = token || process.env.NONOMONSTER_TOKEN || config.token
  if (!credential) throw cliError('请先 auth login 或设置 NONOMONSTER_TOKEN', 'AUTH_REQUIRED')
  if (!/^nono_[A-Za-z0-9_-]{43}$/.test(credential)) throw cliError('Token 格式无效', 'AUTH_REQUIRED')
  const form = body instanceof FormData
  for (let attempt = 0; ; attempt++) {
    try {
      let response = await fetch(server + '/api/v1' + route, { method, redirect: 'manual', signal: AbortSignal.timeout(form ? 900000 : 60000), headers: { Authorization: 'Bearer ' + credential, ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}) }, body: body ? form ? body : JSON.stringify(body) : undefined })
      if (binary && response.status === 302) {
        const location = new URL(response.headers.get('location'))
        if (location.protocol !== 'https:' || location.username || location.password || !/^[a-z0-9-]+-\d+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(location.hostname)) throw cliError('服务器返回了不支持的文件地址', 'UNSAFE_REDIRECT')
        // Never forward the site's bearer token to object storage.
        response = await fetch(location, { redirect: 'error', signal: AbortSignal.timeout(900000) })
      }
      if (!response.ok) {
        const e = await response.json().catch(() => ({}))
        throw Object.assign(new Error(e.error || `请求失败（${response.status}）`), { code: e.code || 'API_ERROR', status: response.status, retryable: !!e.retryable, requestId: e.requestId })
      }
      return binary ? response : response.json()
    } catch (error) {
      if (attempt === 0 && !error.status && (method === 'GET' || idem)) continue
      if (!error.code) error.code = 'NETWORK_ERROR'
      throw error
    }
  }
}
async function secureConfig(value) {
  const filename = configPath()
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 })
  const temporary = filename + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    if (process.platform === 'win32') {
      const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
      const identity = execFileSync(path.join(system32, 'whoami.exe'), [], { encoding: 'utf8', windowsHide: true }).trim()
      execFileSync(path.join(system32, 'icacls.exe'), [temporary, '/inheritance:r', '/grant:r', identity + ':(F)'], { stdio: 'ignore', windowsHide: true })
    } else await chmod(temporary, 0o600)
    await rename(temporary, filename)
  } finally { await rm(temporary, { force: true }) }
}
async function promptToken() {
  if (flags['token-stdin']) {
    let value = ''
    for await (const chunk of process.stdin) { value += chunk; if (value.length > 512) throw cliError('Token 输入过长') }
    return value.trim()
  }
  if (!process.stdin.isTTY) throw cliError('自动化环境请设置 NONOMONSTER_TOKEN 或使用 --token-stdin', 'AUTH_REQUIRED')
  process.stderr.write('粘贴个人 Token（输入不回显）: ')
  const sink = new Writable({ write(_chunk, _encoding, done) { done() } })
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true })
  try { return (await rl.question('')).trim() } finally { rl.close(); process.stderr.write('\n') }
}
async function checksum(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
const mime = file => ({ '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.pdf':'application/pdf' }[path.extname(file).toLowerCase()] || 'application/octet-stream')
async function upload(file, canvasId) {
  const full = path.resolve(file), info = await stat(full)
  if (!info.isFile()) throw cliError('上传目标必须是文件')
  const capabilities = await request('/capabilities')
  if (info.size > capabilities.maxUploadBytes) throw cliError('文件超出服务器大小限制', 'UPLOAD_TOO_LARGE')
  const sha256 = await checksum(full)
  if (capabilities.storageMode === 'cos') {
    const ticket = await request('/uploads', { method: 'POST', body: { name: path.basename(full), type: mime(full), size: info.size, canvasId, sha256 } })
    try {
      const target = new URL(ticket.upload.url)
      if (target.protocol !== 'https:' || !/^[a-z0-9-]+-\d+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(target.hostname)) throw cliError('服务器返回了不支持的上传地址', 'UNSAFE_REDIRECT')
      const form = new FormData()
      for (const [key, value] of Object.entries(ticket.upload.fields)) form.set(key, value)
      form.set('file', await openAsBlob(full, { type: mime(full) }), path.basename(full))
      const result = await fetch(target, { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(900000) })
      if (!result.ok) throw cliError(`云存储上传失败（${result.status}）`, 'STORAGE_ERROR')
      return await request('/uploads/' + encodeURIComponent(ticket.uploadId) + '/complete', { method: 'POST', body: {} })
    } catch (error) {
      await request('/uploads/' + encodeURIComponent(ticket.uploadId), { method: 'DELETE' }).catch(() => {})
      throw error
    }
  }
  const form = new FormData()
  form.set('file', await openAsBlob(full, { type: mime(full) }), path.basename(full))
  form.set('name', path.basename(full))
  form.set('sha256', sha256); if (canvasId) form.set('canvasId', canvasId)
  return request('/assets', { method: 'POST', body: form })
}
async function manifest(file) {
  const full = path.resolve(file || 'nono.project.json')
  const value = validateProject(JSON.parse(await readFile(full, 'utf8')), { local: true })
  const root = await realpath(path.resolve(flags.root || path.dirname(full)))
  const files = []
  for (const item of value.items) if (item.kind !== 'note') {
    const filename = await realpath(path.resolve(path.dirname(full), item.path))
    const relative = path.relative(root, filename)
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw cliError(`素材 ${item.key} 位于授权目录外；如需使用，请显式设置 --root`, 'PATH_OUTSIDE_ROOT')
    const info = await stat(filename)
    if (!info.isFile()) throw cliError(`素材 ${item.key} 不是文件`)
    files.push({ itemKey: item.key, file: filename, size: info.size, sha256: await checksum(filename) })
  }
  return { value, files }
}
function remoteManifest(value) {
  return { schemaVersion: 1, project: value.project, sections: value.sections, items: value.items.map(({ path, ...item }) => item), layout: value.layout }
}
async function save(file, bytes) {
  const full = path.resolve(file)
  await mkdir(path.dirname(full), { recursive: true })
  if (!flags.force && await stat(full).catch(() => null)) throw cliError('输出文件已存在；覆盖需 --force', 'FILE_EXISTS')
  const tmp = full + '.' + randomUUID() + '.tmp'
  try {
    if (bytes instanceof ReadableStream) await pipeline(Readable.fromWeb(bytes), createWriteStream(tmp, { flags: 'wx' }))
    else await writeFile(tmp, bytes, { flag: 'wx' })
    await rename(tmp, full)
  } finally { await rm(tmp, { force: true }) }
  return full
}
const needed = (value, name) => { if (!value) throw cliError('缺少 ' + name); return value }
async function run() {
  for (let i = 0; i < args.length; i++) {
    const argument = args[i]
    if (!argument.startsWith('--')) { positionals.push(argument); continue }
    const key = argument.slice(2)
    if (booleanFlags.has(key)) flags[key] = true
    else if (valueFlags.has(key) && args[i + 1] && !args[i + 1].startsWith('--')) flags[key] = args[++i]
    else throw cliError('未知或缺少值的参数：' + argument)
  }
  jsonOutput = !!flags.json
  if (flags.help || !positionals.length) { if (jsonOutput) output({ help }); else process.stdout.write(help + '\n'); return }
  try { config = JSON.parse(await readFile(configPath(), 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw cliError('本地登录配置无法读取', 'CONFIG_ERROR') }
  const [group, action, key, extra] = positionals
  const route = id => '/canvases/' + encodeURIComponent(needed(id, '画布 ID'))
  if (group === 'auth') {
    if (action === 'logout') { await rm(configPath(), { force: true }); return output({ ok: true, message: '本地登录配置已移除；撤销 Token 请到网站操作。' }) }
    if (action === 'whoami') return output(await request('/me'))
    if (action === 'login') {
      const server = serverUrl(flags.server || process.env.NONOMONSTER_SERVER || config.server)
      flags.server = server
      const token = process.env.NONOMONSTER_TOKEN || await promptToken()
      const me = await request('/me', { token })
      await secureConfig({ server, token }); return output({ ok: true, server, user: { id: me.id, name: me.name }, tokenPrefix: me.token.prefix })
    }
  }
  if (group === 'canvas') {
    if (action === 'list') return output(await request('/canvases?' + new URLSearchParams({ ...(flags.q ? { q: flags.q } : {}), ...(flags.trash ? { trash: 'true' } : {}) })))
    if (action === 'create') return output(await request('/canvases', { method: 'POST', body: { title: needed(flags.title, '--title'), desc: flags.desc || '', visibility: flags.visibility || 'private' } }))
    if (action === 'get') return output(await request(route(key)))
    if (['inspect','pull'].includes(action)) {
      const value = await request(route(key) + '/scene' + (flags.project ? '?projectKey=' + encodeURIComponent(flags.project) : ''))
      if (flags.out) return output({ ok: true, path: await save(flags.out, JSON.stringify(value, null, 2)) })
      if (action === 'pull') throw cliError('canvas pull 需要 --out')
      return output(value)
    }
    if (action === 'update') return output(await request(route(key), { method: 'PATCH', body: { ...(flags.title ? { title: flags.title } : {}), ...(Object.hasOwn(flags,'desc') ? { desc: flags.desc } : {}) } }))
    if (['trash','restore'].includes(action)) return output(await request(route(key) + '/' + action, { method: 'POST', body: {} }))
    if (action === 'delete') return output(await request(route(key), { method: 'DELETE' }))
    if (action === 'members') return output(await request(route(key) + '/members'))
    if (action === 'share') return output(await request(route(key) + '/members/' + encodeURIComponent(needed(extra, '成员 ID')), { method: 'PUT', body: { role: needed(flags.role, '--role') } }))
    if (action === 'unshare') return output(await request(route(key) + '/members/' + encodeURIComponent(needed(extra, '成员 ID')), { method: 'DELETE' }))
    if (action === 'apply') {
      const body = JSON.parse(await readFile(needed(flags.file, '--file'), 'utf8'))
      body.baseClock ??= (await request(route(key) + '/scene')).clock
      return output(await request(route(key) + '/changes', { method: 'POST', body, idem: flags['idempotency-key'] || randomUUID() }))
    }
  }
  if (group === 'asset') {
    const assetRoute = '/assets/' + encodeURIComponent(key || '')
    if (action === 'list') { const query=new URLSearchParams();if(flags.canvas)query.set('canvasId',flags.canvas);if(flags.trash)query.set('trash','true');return output(await request('/assets'+(query.size?'?'+query:''))) }
    if (action === 'upload') return output(await upload(needed(key, '文件路径'), flags.canvas))
    if (action === 'get') { needed(key, '素材 ID'); return output(await request(assetRoute)) }
    if (action === 'update') { needed(key,'素材 ID');const body={};if(flags.name!==undefined)body.name=flags.name;if(flags.projects!==undefined)body.projectIds=flags.projects.split(',').map(s=>s.trim()).filter(Boolean);if(flags.tags!==undefined)body.tags=flags.tags.split(/[,，]/).map(s=>s.trim()).filter(Boolean);return output(await request(assetRoute,{method:'PATCH',body})) }
    if (action === 'delete') { needed(key, '素材 ID'); return output(await request(assetRoute, { method: 'DELETE' })) }
    if (action === 'restore') { needed(key, '素材 ID'); return output(await request(assetRoute + '/restore', { method: 'POST', body: {} })) }
    if (action === 'purge') { needed(key, '素材 ID'); return output(await request(assetRoute + '/permanent', { method: 'DELETE' })) }
    if (action === 'download') { needed(key, '素材 ID'); const destination = needed(flags.out, '--out'); return output({ ok: true, path: await save(destination, (await request(assetRoute + '/content', { binary: true })).body) }) }
  }
  if (group === 'project') {
    if (action === 'init') {
      const directory = path.resolve(key || '.')
      const value = { schemaVersion: 1, project: { key: 'project-' + randomUUID().slice(0,8), title: flags.title || path.basename(directory), phase: 'concept' }, sections: [{ key: 'brief', title: '设计说明' }], items: [{ key: 'brief', kind: 'note', sectionKey: 'brief', title: '设计说明', body: '在这里整理项目目标，再向 items 添加需要上传的材料。' }], layout: { mode: 'sections', preserveExistingPositions: true } }
      return output({ ok: true, path: await save(path.join(directory, 'nono.project.json'), JSON.stringify(value, null, 2)) })
    }
    if (action === 'pull') {
      const canvasId = needed(flags.canvas, '--canvas'), projectKey = needed(flags.project, '--project'), destination = path.resolve(needed(flags.out, '--out'))
      const old = await readdir(destination).catch(e => { if (e.code !== 'ENOENT') throw e; return [] })
      if (old.length && !flags.force) throw cliError('目标目录非空；请使用新目录或 --force', 'FILE_EXISTS')
      const snapshot = await request(route(canvasId) + '/scene?projectKey=' + encodeURIComponent(projectKey))
      const validKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v) && !['__proto__','constructor','prototype'].includes(v)
      for (const e of snapshot.elements) {
        const info = e.integration
        if (!info || !validKey(info.sectionKey) || (info.itemKey && !validKey(info.itemKey)) || !['section','note','image','document'].includes(info.kind)) throw cliError('远端项目标识无效，不能安全导出', 'INVALID_MANIFEST')
      }
      const sections = snapshot.elements.filter(e => e.integration?.kind === 'section').map(e => ({ key: e.integration.sectionKey, title: e.title }))
      if (!sections.length) throw cliError('该画布中没有找到此项目', 'PROJECT_NOT_FOUND')
      const items = []
      for (const element of snapshot.elements.filter(e => e.integration?.itemKey)) {
        const item = { key: element.integration.itemKey, kind: element.integration.kind, sectionKey: element.integration.sectionKey, title: element.title }
        if (item.kind === 'note') item.body = element.text
        else {
          const { asset } = await request('/assets/' + encodeURIComponent(element.assetId))
          const ext = path.extname(asset.name).replace(/[^.A-Za-z0-9]/g, '').slice(0, 16)
          item.path = './assets/' + item.key + ext
          await save(path.join(destination, item.path), (await request('/assets/' + encodeURIComponent(asset.id) + '/content', { binary: true })).body)
        }
        items.push(item)
      }
      const { canvas } = await request(route(canvasId))
      const projectInfo = snapshot.elements.find(e => e.integration?.kind === 'section')?.integration
      const value = { schemaVersion: 1, project: { key: projectKey, title: projectInfo?.projectTitle || canvas.title, phase: projectInfo?.phase || 'concept' }, sections, items, layout: { mode: 'sections', preserveExistingPositions: true } }
      return output({ ok: true, canvasId, clock: snapshot.clock, path: await save(path.join(destination, 'nono.project.json'), JSON.stringify(value, null, 2)), files: items.filter(i => i.path).length })
    }
    const { value, files } = await manifest(key)
    if (action === 'validate') return output({ valid: true, projectKey: value.project.key, items: value.items.length, files: files.map(({ file, ...info }) => info) })
    if (['plan','push'].includes(action)) {
      const canvasId = needed(flags.canvas, '--canvas')
      const { assets } = await request('/assets?canvasId=' + encodeURIComponent(canvasId))
      const binding = {}, missing = []
      for (const entry of files) {
        const existing = assets.find(a => (a.sha256 || a.clientSha256) === entry.sha256)
        if (existing) binding[entry.itemKey] = existing.id
        else if (action === 'push') binding[entry.itemKey] = (await upload(entry.file, canvasId)).asset.id
        else missing.push({ itemKey: entry.itemKey, sha256: entry.sha256, size: entry.size })
      }
      const snapshot = await request(route(canvasId) + '/scene')
      if (action === 'plan' && missing.length) {
        const changes = value.items.map(item => ({ itemKey: item.key, action: snapshot.elements.some(e => e.integration?.projectKey === value.project.key && e.integration?.itemKey === item.key) ? 'check-update' : 'create' }))
        return output({ canvasId, projectKey: value.project.key, dryRun: true, exact: false, uploadsRequired: missing, items: changes, message: '缺失素材尚未上传；提交时服务端会重新检查差异与版本。' })
      }
      return output(await request(route(canvasId) + '/imports', { method: 'POST', body: { manifest: remoteManifest(value), assets: binding, baseClock: snapshot.clock, dryRun: action === 'plan' }, idem: flags['idempotency-key'] || randomUUID() }))
    }
  }
  if (group === 'history') {
    const base = route(needed(flags.canvas, '--canvas'))
    if (action === 'list') return output(await request(base + '/changes'))
    if (action === 'get') return output(await request(base + '/changes/' + encodeURIComponent(needed(key, '提交 ID'))))
    if (action === 'revert') return output(await request(base + '/changes/' + encodeURIComponent(needed(key, '提交 ID')) + '/revert', { method: 'POST', body: { baseClock: (await request(base + '/scene')).clock }, idem: flags['idempotency-key'] || randomUUID() }))
  }
  throw cliError('不支持的命令，请使用 --help')
}
run().catch(error => { output({ ok: false, code: error.code || 'CLI_ERROR', error: error.message, ...(error.status ? { status: error.status } : {}), retryable: !!error.retryable, ...(error.requestId ? { requestId: error.requestId } : {}) }); process.exitCode = 1 })
