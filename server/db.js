import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { canCanvas, canAsset } from './permissions.js'
import { asModelAsset } from '../shared/model-formats.js'

export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(path.join(dataDir, 'lotus.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
      name TEXT NOT NULL, color TEXT NOT NULL, role TEXT NOT NULL DEFAULT '成员',
      account_role TEXT NOT NULL DEFAULT 'member', created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, prefix TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL, canvas_ids TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS api_tokens_user ON api_tokens(user_id);
    CREATE TABLE IF NOT EXISTS upload_intents (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      json TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS upload_intents_user ON upload_intents(user_id, expires_at);
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS assets_content_identity ON records (
      json_extract(json,'$.uploader'), coalesce(json_extract(json,'$.canvasId'),''), json_extract(json,'$.sha256')
    ) WHERE collection='assets' AND json_extract(json,'$.sha256') IS NOT NULL;
    INSERT OR IGNORE INTO settings VALUES ('revision', '0');
    INSERT OR IGNORE INTO settings VALUES ('schema_version', '1');`)
  const get = (collection, id) => {
    const row = db.prepare('SELECT json FROM records WHERE collection=? AND id=?').get(collection, id)
    const value = row ? JSON.parse(row.json) : null
    return collection === 'assets' ? asModelAsset(value) : value
  }
  const list = (collection) => db.prepare('SELECT json FROM records WHERE collection=? ORDER BY rowid').all(collection).map(r => { const value = JSON.parse(r.json); return collection === 'assets' ? asModelAsset(value) : value })
  const put = (collection, value) => db.prepare('INSERT INTO records VALUES (?, ?, ?) ON CONFLICT(collection,id) DO UPDATE SET json=excluded.json').run(collection, value.id, JSON.stringify(value))
  const del = (collection, id) => db.prepare('DELETE FROM records WHERE collection=? AND id=?').run(collection, id)
  const setting = (key) => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value
  const setSetting = (key, value) => db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value))
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const touch = () => setSetting('revision', Number(setting('revision')) + 1)
  const members = () => db.prepare('SELECT id, username, name, color, role, account_role AS accountRole FROM users ORDER BY created_at, id').all()
  const state = (userId) => {
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId)
    const canvases = list('canvases').filter(c => canCanvas(user, c))
    const ids = new Set(canvases.map(c => c.id))
    return ({
    revision: Number(setting('revision')), meId: userId, members: members(),
    canvases, assets: list('assets').filter(a => canAsset({ get }, user, a)).reverse(),
    comments: list('comments').filter(c => ids.has(c.canvasId)),
    messages: list('messages').filter(m => m.channelId === 'general' || ids.has(m.channelId.slice(2))),
  }) }
  return { db, get, list, put, del, setting, setSetting, tx, touch, members, state }
}
