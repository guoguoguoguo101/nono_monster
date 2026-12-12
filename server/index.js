import { createApplication } from './app.js'

const application = createApplication()
const port = Number(process.env.PORT || 8787)
application.server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`荷花池服务已启动：http://localhost:${port}`))
let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (stopping) return
  stopping = true
  await application.close()
})
