import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const destination = path.join(root, 'downloads')
mkdirSync(destination, { recursive: true })
const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
const result = JSON.parse(execFileSync(process.execPath, [npm, 'pack', './cli', '--pack-destination', destination, '--cache', path.join(root, '.npm-cache'), '--ignore-scripts', '--offline', '--json'], { cwd: root, encoding: 'utf8', windowsHide: true }))
renameSync(path.join(destination, result[0].filename), path.join(destination, 'nonomonster-cli.tgz'))
console.log('CLI package ready: downloads/nonomonster-cli.tgz')
