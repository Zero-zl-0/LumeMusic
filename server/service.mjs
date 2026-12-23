import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const hash = (value) => createHash('sha256').update(value).digest()
const random = () => randomBytes(32).toString('hex')
const derive = promisify(scrypt)
const limit = 12 * 1024 * 1024
const lifetime = 30 * 86400_000
const reject = (code) => {
  throw new Failure(code)
}
class Failure extends Error {
  constructor(code) {
    super()
    this.code = code
  }
}

async function json(req, max) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') reject(415)
  if (Number(req.headers['content-length']) > max) reject(413)
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) reject(413)
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  reject(400)
}

export function service({ filename, invite, dev = false, now = Date.now, selfSignup = true }) {
  if (!invite || !/^[a-zA-Z0-9_-]{16,128}$/.test(invite))
    throw Error('Set a random LUME_INVITE (16–128 characters)')
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
  db.exec(
    'CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, salt TEXT NOT NULL, verifier BLOB NOT NULL, rev INTEGER NOT NULL DEFAULT 0, vault TEXT);' +
      'CREATE TABLE IF NOT EXISTS sessions (digest BLOB PRIMARY KEY, name TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE, expires INTEGER NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);',
  )
  const buckets = new Map()
  function throttle(key, max, windowMs = 60000) {
    const t = now()
    if (buckets.size >= 4096) {
      for (const [k, v] of buckets) if (v.until <= t) buckets.delete(k)
      if (buckets.size >= 4096 && !buckets.has(key)) reject(429)
    }
    let b = buckets.get(key)
    if (!b || b.until <= t) buckets.set(key, (b = { until: t + windowMs, n: 0 }))
    if (++b.n > max) reject(429)
  }
  // Temporary invites intentionally expire on restart. Never distribute LUME_INVITE.
  const tickets = new Map()
  const ticketId = (code) => hash(code).toString('hex')
  let hashing = false
  async function dispatch(req) {
    const path = req.url
    if (req.method === 'GET' && path === '/v1/health') return { ok: true }
    if (req.method !== 'POST') reject(405)
    // The supplied Caddyfile overwrites this header, and the API port is private.
    const ip = req.headers['x-real-ip'] || req.socket.remoteAddress
    throttle('ip:' + ip, 180)
    if (path === '/v1/invite') {
      if (!selfSignup) reject(403)
      throttle('invite:' + ip, 5)
      await json(req, 256)
      const time = now()
      for (const [id, entry] of tickets) if (entry.expires <= time) tickets.delete(id)
      if (tickets.size >= 4096) reject(429)
      const invitation = randomBytes(16).toString('hex')
      tickets.set(ticketId(invitation), { ip, expires: time + 300000 })
      return { invitation }
    }
    if (path === '/v1/register' || path === '/v1/login') {
      throttle('auth:' + ip, 12)
      const { name, proof, invitation } = await json(req, 2048)
      if (
        typeof name !== 'string' ||
        !/^[a-z0-9_]{3,32}$/.test(name) ||
        typeof proof !== 'string' ||
        !/^[0-9a-f]{64}$/.test(proof)
      )
        reject(400)
      throttle('account:' + name, 10)
      const signup = path === '/v1/register'
      let ticket
      if (signup) {
        if (typeof invitation !== 'string') reject(403)
        if (!timingSafeEqual(hash(invitation), hash(invite))) {
          ticket = ticketId(invitation)
          const entry = tickets.get(ticket)
          if (!entry || entry.ip !== ip || entry.expires <= now()) reject(403)
        }
      }
      if (hashing) reject(429)
      const user = db.prepare('SELECT salt,verifier FROM users WHERE name=?').get(name)
      if (signup && user) reject(409)
      if (ticket) throttle('signup:' + ip, 5, 3600000)
      const salt = user?.salt ?? random()
      hashing = true
      let verifier
      try {
        verifier = await derive(proof, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 })
      } finally {
        hashing = false
      }
      if (signup) {
        db.prepare('INSERT INTO users(name,salt,verifier) VALUES(?,?,?)').run(name, salt, verifier)
        if (ticket) tickets.delete(ticket)
      } else if (!user || !timingSafeEqual(user.verifier, verifier)) reject(401)
      const token = random()
      const expires = now() + lifetime
      db.prepare('DELETE FROM sessions WHERE expires<=?').run(now())
      db.prepare(
        'DELETE FROM sessions WHERE name=? AND rowid NOT IN (SELECT rowid FROM sessions WHERE name=? ORDER BY rowid DESC LIMIT 19)',
      ).run(name, name)
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token), name, expires)
      return { token, expires }
    }
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')
    if (!bearer) reject(401)
    const digest = hash(bearer[1])
    const { name } =
      db.prepare('SELECT name FROM sessions WHERE digest=? AND expires>?').get(digest, now()) ?? {}
    if (!name) reject(401)
    throttle('data:' + name, 90)
    const body = await json(req, path === '/v1/push' ? limit + 1024 : 1024)
    // A session may have been revoked during a slow upload.
    if (!db.prepare('SELECT 1 FROM sessions WHERE digest=? AND expires>?').get(digest, now()))
      reject(401)
    if (path === '/v1/logout') {
      if (body.all === true) db.prepare('DELETE FROM sessions WHERE name=?').run(name)
      else db.prepare('DELETE FROM sessions WHERE digest=?').run(digest)
      return { ok: true }
    }
    const { rev, vault } = body
    if (!Number.isSafeInteger(rev) || rev < 0) reject(400)
    if (path === '/v1/pull') {
      const current = db.prepare('SELECT rev FROM users WHERE name=?').get(name).rev
      if (rev === current) return { rev }
      return db.prepare('SELECT rev,vault FROM users WHERE name=?').get(name)
    }
    if (path === '/v1/push') {
      if (
        typeof vault !== 'string' ||
        vault.length < 40 ||
        vault.length > limit ||
        vault.length % 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(vault)
      )
        reject(400)
      const { changes } = db
        .prepare('UPDATE users SET vault=?,rev=rev+1 WHERE name=? AND rev=?')
        .run(vault, name, rev)
      if (!changes) reject(409)
      return { rev: rev + 1 }
    }
    reject(404)
  }
  const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    if (req.headers.origin) {
      if (!dev || req.headers.origin !== 'http://127.0.0.1:1420') {
        res.writeHead(403).end('{}')
        return
      }
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
      res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization')
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end()
        return
      }
    }
    try {
      const result = await dispatch(req)
      res.end(JSON.stringify(result))
    } catch (err) {
      res.writeHead(err instanceof Failure ? err.code : 500).end('{}')
    }
  })
  server.on('close', () => db.close())
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  const dev = process.env.LUME_DEV === '1'
  const server = service({
    filename: process.env.LUME_DB || 'lume.sqlite',
    invite: process.env.LUME_INVITE,
    selfSignup: process.env.LUME_SELF_SIGNUP !== '0',
    dev,
  })
  server.listen(8787, dev || process.env.LUME_CONTAINER !== '1' ? '127.0.0.1' : '0.0.0.0')
  process.on('SIGTERM', () => server.close())
}
