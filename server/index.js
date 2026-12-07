import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'
import { handleNodeAnalysisRequest } from './ilmu.js'
import { handleNodeGithubRequest } from './github.js'
import { handleNodeGdocsRequest } from './gdocs.js'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_DIST_DIR = resolve(SERVER_DIR, '..', 'dist')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
}

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt'])
const STATIC_ASSET_CACHE = new Map()
const MAX_CACHED_ASSETS = 80

function getCompressedStatic(filePath, encoding, isAsset) {
  const key = `${filePath}|${encoding}`
  if (isAsset && STATIC_ASSET_CACHE.has(key)) {
    return STATIC_ASSET_CACHE.get(key)
  }
  const raw = readFileSync(filePath)
  const payload =
    encoding === 'br'
      ? brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
      : encoding === 'gzip'
        ? gzipSync(raw, { level: 6 })
        : raw
  if (isAsset) {
    if (STATIC_ASSET_CACHE.size >= MAX_CACHED_ASSETS) {
      const oldest = STATIC_ASSET_CACHE.keys().next().value
      STATIC_ASSET_CACHE.delete(oldest)
    }
    STATIC_ASSET_CACHE.set(key, payload)
  }
  return payload
}

function sendStaticFile(req, res, filePath, isAsset) {
  const ext = extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
  res.setHeader('Cache-Control', isAsset ? 'public, max-age=31536000, immutable' : 'no-cache')

  if (COMPRESSIBLE_EXTS.has(ext)) {
    const accept = String(req.headers?.['accept-encoding'] || '').toLowerCase()
    const encoding = accept.includes('br') ? 'br' : accept.includes('gzip') ? 'gzip' : ''
    res.setHeader('Vary', 'Accept-Encoding')
    if (encoding) {
      const payload = getCompressedStatic(filePath, encoding, isAsset)
      res.setHeader('Content-Encoding', encoding)
      res.setHeader('Content-Length', payload.byteLength)
      res.end(req.method === 'HEAD' ? undefined : payload)
      return
    }
  }

  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(filePath).pipe(res)
}

/**
 * Unified HTTP request handler for Railway/Node production hosting:
 * routes /api/* handlers and serves the built Vite SPA from dist/.
 */
export async function handleAppRequest(req, res, { distDir = DEFAULT_DIST_DIR, env = process.env } = {}) {
  const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname

  if (pathname === '/health') {
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ ok: true }))
    return
  }

  if (pathname === '/api/analysis') {
    return handleNodeAnalysisRequest(req, res, {
      apiKey: env.ILMU_API_KEY,
      supabaseUrl: env.VITE_SUPABASE_URL,
      supabaseAnonKey:
        env.VITE_SUPABASE_ANON_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY
    })
  }

  if (pathname === '/api/github') {
    return handleNodeGithubRequest(req, res, {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      webhookSecret: env.GITHUB_WEBHOOK_SECRET,
      sessionSecret: env.GITHUB_SESSION_SECRET
    })
  }

  if (pathname === '/api/gdocs') {
    return handleNodeGdocsRequest(req, res, {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      sessionSecret: env.GOOGLE_SESSION_SECRET
    })
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Method not allowed.' }))
    return
  }

  const root = resolve(distDir)
  const relPath = decodeURIComponent(pathname).replace(/^\/+/, '')
  const candidate = resolve(root, relPath || 'index.html')

  if ((candidate === root || candidate.startsWith(`${root}\\`) || candidate.startsWith(`${root}/`)) && existsSync(candidate) && statSync(candidate).isFile()) {
    const isAsset = relPath.startsWith('assets/')
    return sendStaticFile(req, res, candidate, isAsset)
  }

  const indexFile = join(root, 'index.html')
  if (existsSync(indexFile)) {
    return sendStaticFile(req, res, indexFile, false)
  }

  res.statusCode = 404
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.end('Not found. Run "npm run build" before starting the server.')
}

export function startAppServer({ port = Number(process.env.PORT || 4173), host = '0.0.0.0' } = {}) {
  const server = createServer((req, res) => {
    Promise.resolve(handleAppRequest(req, res)).catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: err?.message || 'Internal server error.' }))
      }
    })
  })
  return new Promise((resolveStart) => {
    server.listen(port, host, () => resolveStart(server))
  })
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isEntrypoint) {
  const port = Number(process.env.PORT || 4173)
  startAppServer({ port }).then(() => {
    console.log(`Synkita server listening on http://0.0.0.0:${port}`)
  })
}
