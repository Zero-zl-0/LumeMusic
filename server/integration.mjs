import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { service } from './service.mjs'

test('invite, account isolation, compare-and-swap, revocation and expiry', async (t) => {
  const invite = randomBytes(16).toString('hex')
  let time = Date.now()
  const server = service({ filename: ':memory:', invite, now: () => time })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  async function request(action, body, token, status = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/v1/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, status, action)
    return res.json()
  }
  const user = { name: 'alice', proof: randomBytes(32).toString('hex') }
  await request('register', user, undefined, 403)
  const a = await request('register', { ...user, invitation: invite })
  await request('register', { ...user, invitation: invite }, undefined, 409)
  await request('login', { ...user, proof: randomBytes(32).toString('hex') }, undefined, 401)
  const b = await request('login', user)
  assert.notEqual(a.token, b.token)
  const c = await request('register', { ...user, name: 'charlie', invitation: invite })
  const vault = randomBytes(60).toString('base64')
  await request('pull', { rev: 0 }, undefined, 401)
  await request('push', { rev: 0, vault: 'invalid' }, a.token, 400)
  assert.deepEqual(await request('push', { rev: 0, vault }, a.token), { rev: 1 })
  await request('push', { rev: 0, vault }, b.token, 409)
  assert.deepEqual(await request('pull', { rev: 0 }, b.token), { rev: 1, vault })
  assert.deepEqual(await request('pull', { rev: 1 }, b.token), { rev: 1 })
  assert.deepEqual(await request('pull', { rev: 0, name: 'alice' }, c.token), { rev: 0 })
  await request('logout', {}, a.token)
  await request('pull', { rev: 0 }, a.token, 401)
  await request('pull', { rev: 0 }, b.token)
  const d = await request('login', user)
  await request('logout', { all: true }, b.token)
  await request('pull', { rev: 0 }, d.token, 401)
  await request('pull', { rev: 0 }, c.token)
  time += 31 * 86400000
  await request('pull', { rev: 0 }, c.token, 401)
  for (let i = 0; i < 10; i++) await request('login', { name: 'alice' }, undefined, 400)
  await request('login', {}, undefined, 400)
  await request('login', {}, undefined, 400)
  await request('login', {}, undefined, 429)
})
