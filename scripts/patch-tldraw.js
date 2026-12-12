import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Local fork requested by the project owner. This changes runtime behavior only;
// it does not grant any rights under tldraw's license or remove its notices.
const root = fileURLToPath(new URL('../', import.meta.url))
const directory = path.join(root, 'node_modules', '@tldraw', 'editor')
const { version } = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
if (version !== '5.7.0') throw new Error(`Review the tldraw local patch before using editor ${version}; expected 5.7.0`)
const enabled = process.env.TLDRAW_LOCAL_MODE !== 'false'
const original = 'this.isDevelopment = this.getIsDevelopment();'
const patched = 'this.isDevelopment = true; // NONO_LOCAL_TLDRAW_MODE'
const files = ['dist-esm/lib/license/LicenseManager.mjs', 'dist-cjs/lib/license/LicenseManager.js']
// Validate every target before writing, so an unexpected dependency layout fails explicitly.
const updates = files.map(file => {
  const target = path.join(directory, file)
  const source = readFileSync(target, 'utf8')
  if (!source.includes(original) && !source.includes(patched)) throw new Error(`Cannot locate tldraw patch target: ${file}`)
  return { target, content: enabled ? source.replace(original, patched) : source.replace(patched, original) }
})
for (const { target, content } of updates) writeFileSync(target, content)
console.log(`tldraw 5.7.0 local runtime mode: ${enabled ? 'enabled' : 'restored upstream behavior'}`)
