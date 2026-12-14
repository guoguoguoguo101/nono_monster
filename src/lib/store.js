import { useSyncExternalStore } from 'react'
import { request, notifyError } from './api.js'
import { setModelCacheScope, clearModelCache } from './model-cache.js'
import { resetUploads } from './upload-queue.js'

let publicSettings = { tldrawLicenseKey: '', registrationRequiresInvite: true, maxUploadBytes: 100 * 1024 * 1024, storageMode: 'local' }
const empty = () => ({ revision: -1, meId: null, members: [], canvases: [], comments: [], assets: [], messages: [], auth: 'loading', connection: 'connecting', ...publicSettings })
let state = empty()
const listeners = new Set()
const set = patch => { state = { ...state, ...patch }; listeners.forEach(l => l()) }
export const getState = () => state
export function useStore() { return useSyncExternalStore(l => (listeners.add(l), () => listeners.delete(l)), () => state) }
export const useMe = () => { const s = useStore(); return s.members.find(m => m.id === s.meId) }
export const memberOf = (s, id) => s.members.find(m => m.id === id) || { id, name: '已移除成员', color: '#888' }
export const MEMBER_COLORS = ['#ffd166', '#ff7ab6', '#5ee0e0', '#b48cff', '#9be564', '#ff8a5b', '#7aa2ff', '#6ee7b7']

let events, refreshTimer, refreshPromise, refreshAgain = false, generation = 0
let commands = Promise.resolve()
function disconnect() {
  generation++
  events?.close(); events = null
  clearTimeout(refreshTimer)
}
export function acceptState(data, initialize = false) {
  if (!initialize && (state.auth !== 'ready' || data.meId !== state.meId)) return
  const { agentToken, ...safe } = data
  if (data.revision >= state.revision) { setModelCacheScope(data.meId); set({ ...safe, auth: 'ready' }) }
}
export const clearNewAgentToken = () => set({ newAgentToken: null })
async function refresh() {
  if (refreshPromise) { refreshAgain = true; return refreshPromise }
  const current = generation
  refreshPromise = request('/api/state').then(data => { if (current === generation) acceptState(data) })
    .catch(error => { if (current === generation && error.status !== 401) set({ connection: 'offline' }) })
    .finally(() => { refreshPromise = null; if (refreshAgain) { refreshAgain = false; if (state.auth === 'ready') refresh() } })
  return refreshPromise
}
function connect() {
  disconnect()
  events = new EventSource('/api/events')
  events.onopen = () => { set({ connection: 'online' }); refresh() }
  events.onmessage = event => {
    if (Number(event.data) <= state.revision) return
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(refresh, 80)
  }
  events.onerror = () => { set({ connection: 'offline' }); refresh() }
}
window.addEventListener('lotus:session-expired', () => {
  resetUploads()
  setModelCacheScope(null)
  disconnect(); state = empty(); set({ auth: 'login', connection: 'offline' })
})
window.addEventListener('online', () => { if (state.auth === 'ready') refresh() })
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.auth === 'ready') refresh() })

export async function bootstrap() {
  try {
    const result = await request('/api/auth')
    publicSettings = { tldrawLicenseKey: result.tldrawLicenseKey || '', registrationRequiresInvite: result.registrationRequiresInvite !== false, maxUploadBytes: result.maxUploadBytes || 100 * 1024 * 1024, storageMode: result.storageMode || 'local' }
    set(publicSettings)
    if (!result.authenticated) return set({ auth: result.setupRequired ? 'setup' : 'login', registrationRequiresInvite: result.registrationRequiresInvite })
    acceptState(await request('/api/state'), true); connect()
  } catch (error) { set({ auth: 'error', error: error.message }) }
}
export async function signIn(mode, data) {
  const result = await request('/api/' + mode, { method: 'POST', body: data })
  resetUploads(); clearModelCache(); state = empty(); acceptState(result, true); set({ newAgentToken: result.agentToken || null }); connect()
}
export async function signOut() {
  try { await request('/api/logout', { method: 'POST' }) }
  catch (error) { notifyError(error); return }
  resetUploads(); setModelCacheScope(null); disconnect(); state = empty(); set({ auth: 'login' })
}

// Serialize mutations from this browser; each command is one server transaction.
function command(action, args = {}) {
  const current = generation
  const task = commands.then(async () => {
    if (current !== generation || state.auth !== 'ready') throw new Error('登录状态已变化，请重试')
    const data = await request('/api/actions', { method: 'POST', body: { action, ...args } })
    if (current === generation) acceptState(data.state)
    return data.result
  })
  commands = task.catch(() => {})
  return task.catch(error => { notifyError(error); return null })
}
export const createCanvas = ({ title, desc = '' } = {}) => command('createCanvas', { title, desc })
export const updateCanvas = (id, patch) => command('updateCanvas', { id, patch })
export const trashCanvas = id => command('trashCanvas', { id })
export const restoreCanvas = id => command('restoreCanvas', { id })
export const deleteCanvas = id => command('deleteCanvas', { id })
export const updateAsset = (id, patch) => command('updateAsset', { id, patch })
export const setAssetsProject = (ids, canvasId) => command('setAssetsProject', { ids, canvasId })
export const removeAssets = ids => command('removeAssets', { ids })
export const restoreAssets = ids => command('restoreAssets', { ids })
export const deleteAssets = ids => command('deleteAssets', { ids })
export const setAssetProjects = (ids, projectIds) => command('setAssetProjects', { ids, projectIds })
export const addPin = (canvasId, x, y) => command('addPin', { canvasId, x, y })
export const addCanvasComment = (canvasId, text) => command('addPin', { canvasId, scope: 'canvas', text })
export const updatePin = (id, patch) => command('updatePin', { id, patch })
export const deletePin = id => command('deletePin', { id })
export const replyPin = (id, text) => command('replyPin', { id, text })
export const sendMessage = (channelId, text, attach = []) => command('sendMessage', { channelId, text, attach })
export const deleteMessage = id => command('deleteMessage', { id })
export const toggleReaction = (id, emoji) => command('toggleReaction', { id, emoji })
export const updateMember = (id, patch) => command('updateMember', { id, patch })
export const removeMember = id => command('removeMember', { id })
export const rotateInvite = () => command('rotateInvite')
