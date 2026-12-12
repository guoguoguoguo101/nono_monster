import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { TLSocketRoom, SQLiteSyncStorage, NodeSqliteWrapper } from '@tldraw/sync-core'
import { createTLSchema, defaultShapeSchemas } from '@tldraw/tlschema'
import { fileCardProps } from '../shared/file-card.js'
import { assetIdFromSource } from '../shared/assets.js'

export function createRooms(dataDir, repo, broadcast) {
  const dir = path.join(dataDir, 'rooms')
  mkdirSync(dir, { recursive: true })
  const rooms = new Map()
  const tombstones = new Set(repo.list('asset_tombstones').map(a => a.id))
  const scrub = room => room.storage.transaction(txn => {
    const records = [...txn.entries()].map(([, record]) => record)
    const assets = new Set(records.filter(r => r.typeName === 'asset' && tombstones.has(assetIdFromSource(r.props?.src))).map(r => r.id))
    const removed = new Set(records.filter(r => r.typeName === 'shape' && (assets.has(r.props?.assetId) || (r.type === 'file-card' && tombstones.has(r.props.assetId)))).map(r => r.id))
    for (const r of records) if (removed.has(r.id) || assets.has(r.id) || (r.typeName === 'binding' && (removed.has(r.fromId) || removed.has(r.toId)))) txn.delete(r.id)
  })
  const schema = createTLSchema({ shapes: { ...defaultShapeSchemas, 'file-card': { props: fileCardProps } } })
  const close = (id) => {
    const entry = rooms.get(id)
    if (!entry) return
    rooms.delete(id)
    clearTimeout(entry.timer)
    entry.room.close()
    entry.unsubscribe()
    entry.room.storage.pruneTombstones?.cancel?.()
    entry.db.close()
  }
  const get = id => {
    if (rooms.has(id)) {
      const entry = rooms.get(id)
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => { if (!entry.room.getNumActiveSessions()) close(id) }, 60000).unref()
      return entry.room
    }
    const db = new DatabaseSync(path.join(dir, id + '.sqlite'))
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    db.exec('CREATE TABLE IF NOT EXISTS agent_changes (id TEXT PRIMARY KEY, actor TEXT NOT NULL, idem TEXT NOT NULL, request_hash TEXT NOT NULL, response TEXT NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(actor, idem));')
    const storage = new SQLiteSyncStorage({ sql: new NodeSqliteWrapper(db) })
    const entry = { db, room: null, timer: null, unsubscribe: () => {} }
    const room = new TLSocketRoom({ schema, storage, onSessionRemoved: (_, { numSessionsRemaining }) => {
      if (!numSessionsRemaining && rooms.has(id)) {
        clearTimeout(entry.timer)
        entry.timer = setTimeout(() => close(id), 60000).unref()
      }
    } })
    entry.room = room
    // The records themselves are persisted transactionally by SQLiteSyncStorage, before acknowledgement.
    entry.unsubscribe = storage.onChange(() => {
      if (tombstones.size && !entry.scrubQueued) {
        entry.scrubQueued = true
        queueMicrotask(() => { entry.scrubQueued = false; if (rooms.get(id) === entry) scrub(room) })
      }
      const canvas = repo.get('canvases', id)
      if (!canvas) return
      if (Date.now() - canvas.updatedAt > 10000) {
        repo.tx(() => { repo.put('canvases', { ...canvas, updatedAt: Date.now() }); repo.touch() })
        broadcast()
      }
    })
    entry.timer = setTimeout(() => { if (!room.getNumActiveSessions()) close(id) }, 60000).unref()
    rooms.set(id, entry)
    if (tombstones.size) scrub(room)
    return room
  }
  const remove = id => {
    close(id)
    for (const suffix of ['.sqlite', '.sqlite-wal', '.sqlite-shm']) rmSync(path.join(dir, id + suffix), { force: true })
  }
  const referencedAssets = assetIds => {
    const targets = new Set(assetIds), found = new Set()
    if (!targets.size) return found
    for (const canvas of repo.list('canvases')) {
      const records = get(canvas.id).getCurrentSnapshot().documents.map(d => d.state)
      const assetRecords = new Map(records.filter(r => r.typeName === 'asset').map(r => [r.id, assetIdFromSource(r.props?.src)]))
      for (const record of records) if (record.typeName === 'shape') {
        const key = record.type === 'file-card' ? record.props.assetId : assetRecords.get(record.props?.assetId)
        if (targets.has(key)) found.add(key)
      }
      if (found.size === targets.size) break
    }
    return found
  }
  const references = assetId => referencedAssets([assetId]).has(assetId)
  const assetLinks = assetIds => {
    const targets = new Set(assetIds), links = []
    for (const canvas of repo.list('canvases')) {
      const records = get(canvas.id).getCurrentSnapshot().documents.map(d => d.state)
      const assets = new Map(records.filter(r => r.typeName === 'asset').map(r => [r.id, assetIdFromSource(r.props?.src)]))
      const matches = records.filter(r => r.typeName === 'shape' && targets.has(r.type === 'file-card' ? r.props.assetId : assets.get(r.props?.assetId)))
      if (matches.length) links.push({ canvas, shapeIds: matches.map(r => r.id) })
    }
    return links
  }
  const purgeAssets = ids => {
    ids.forEach(id => tombstones.add(id))
    for (const canvas of repo.list('canvases')) {
      const room = get(canvas.id); scrub(room)
      const db = rooms.get(canvas.id).db
      for (const id of ids) db.prepare('DELETE FROM agent_changes WHERE instr(before_json,?)>0 OR instr(after_json,?)>0').run(id, id)
    }
  }
  return { get, database: id => { get(id); return rooms.get(id).db }, close, remove, references, referencedAssets, assetLinks, purgeAssets, closeAll: () => [...rooms.keys()].forEach(close), schema }
}
