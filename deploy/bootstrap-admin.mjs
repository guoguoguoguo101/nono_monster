// Executed via docker exec -i, before any public proxy points at the new app.
let input = ''
for await (const chunk of process.stdin) { input += chunk; if (input.length > 4096) throw new Error('Input too large') }
const response = await fetch('http://127.0.0.1:8787/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: input })
const data = await response.json()
if (!response.ok) { console.error(data.error || 'Setup failed'); process.exitCode = 1 }
else console.log(JSON.stringify({ created: true, userId: data.meId, agentToken: data.agentToken?.token, note: '请保存 Token，或登录后在成员页重新创建。' }))
