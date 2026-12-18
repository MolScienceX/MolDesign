import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const root = path.resolve('dist-web')
const port = Number(process.env.PORT ?? 5218)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
}

if (!existsSync(root)) {
  console.error(`找不到生产构建目录：${root}；请先运行 npm run build:web`)
  process.exit(1)
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`)
  const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
  const file = path.resolve(root, relative)
  if (!file.startsWith(root)) {
    response.writeHead(403).end('Forbidden')
    return
  }
  const target = existsSync(file) && statSync(file).isFile() ? file : path.join(root, 'index.html')
  response.writeHead(200, { 'Content-Type': types[path.extname(target).toLowerCase()] ?? 'application/octet-stream' })
  createReadStream(target).pipe(response)
}).listen(port, '127.0.0.1', () => {
  console.log(`生产 Web 构建已就绪：http://127.0.0.1:${port}`)
})
