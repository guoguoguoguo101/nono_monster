import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, lstatSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()).replace(/[-:]/g, '').replace(' ', '-')
const name = 'lotus-canvas-' + stamp
const release = path.join(root, 'releases', name)
mkdirSync(release, { recursive: true })
const entries = ['package.json','package-lock.json','dist','server','shared',
  'cli/index.js','cli/project.js','cli/package.json','cli/README.md',
  'docs/AGENT_CLI.md','docs/AGENT_INTEGRATION.md',
  'docs/PREVIEW_OPTIMIZATION.md','docs/COS_STORAGE.md','scripts/migrate-cos.js','deploy/ip-test',
  'deploy/runtime.Dockerfile','deploy/compose.production.yaml','deploy/nginx.site.conf',
  'deploy/bootstrap-admin.py','deploy/bootstrap-admin.mjs','deploy/README.md']
for (const file of entries) {
  mkdirSync(path.dirname(path.join(release, file)), { recursive: true })
  cpSync(path.join(root, file), path.join(release, file), { recursive: true, filter: source => {
    const parts = path.relative(root, source).split(path.sep)
    if (parts.some(p => ['node_modules','.git','data','.test-data','.npm-cache','test'].includes(p) || p.startsWith('.env'))) return false
    if (lstatSync(source).isSymbolicLink()) return false
    if (['server','shared'].includes(parts[0]) && lstatSync(source).isFile() && !/\.m?js$/.test(source)) return false
    return true
  } })
}
mkdirSync(path.join(release, 'downloads'))
cpSync(path.join(root, 'downloads', 'nonomonster-cli.tgz'), path.join(release, 'downloads', 'nonomonster-cli.tgz'))
writeFileSync(path.join(release, '.dockerignore'), '.env\n.env.*\ndata\nbackup\n*.tar.gz\n')
const files = {}
function visit(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) visit(full)
    else files[path.relative(release, full).split(path.sep).join('/')] = createHash('sha256').update(readFileSync(full)).digest('hex')
  }
}
visit(release)
writeFileSync(path.join(release, 'release.json'), JSON.stringify({ id: stamp, name, image: 'nonomonster/lotus-canvas:' + stamp, builtAt: new Date().toISOString(), buildNode: process.version, files }, null, 2))
const archive = path.join(root, 'releases', name + '.tar.gz')
execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-czf', archive, '-C', path.dirname(release), name], { stdio: 'inherit', windowsHide: true })
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
writeFileSync(archive + '.sha256', digest + '  ' + path.basename(archive) + '\n')
console.log(JSON.stringify({ release, archive, sha256: digest }))
