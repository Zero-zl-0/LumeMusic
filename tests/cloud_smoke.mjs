import { chromium } from 'playwright-core'
import { service } from '../server/service.mjs'
import { createServer } from 'vite'
import { randomBytes } from 'node:crypto'
import { strict as assert } from 'node:assert'
const invite = randomBytes(20).toString('hex'),
  pw = randomBytes(12).toString('hex')
const svc = service({ filename: ':memory:', invite, dev: true })
svc.listen(8787, '127.0.0.1')
const vite = await createServer()
await vite.listen()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  async function open(page) {
    await page.goto('http://127.0.0.1:1420')
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => console.log(e.message))
    await page.locator('button[title=设置]:visible').first().click()
    await page.getByRole('button', { name: '账号与同步' }).click()
  }
  async function login(page, signup) {
    await open(page)
    await page.getByText('登录 / 注册').click()
    const address = page.locator('[name=server]')
    assert.equal(await address.inputValue(), '103.185.249.95')
    assert.equal(await address.isEditable(), false)
    if (signup) {
      await page.getByText('注册新账号').click()
      await page.getByRole('button', { name: '获取邀请码' }).click()
      await page.getByText(/已填入一次性邀请码/).waitFor()
      const ticket = await page.locator('[name=invite]').inputValue()
      assert.match(ticket, /^[a-f0-9]{32}$/)
      assert.notEqual(ticket, invite)
      await page.locator('[name=merge]').check()
    }
    await page.locator('[name=trust]').check()
    await page.locator('[name=name]').fill('album1')
    await page.locator('[name=password]').fill(pw)
    await page.locator('.cloud-account button[type=submit]').click()
    await page.getByText(/已同步 ·/).waitFor()
  }
  const a = await browser.newPage(),
    b = await browser.newPage()
  await a.addInitScript(() => {
    localStorage.setItem(
      'lumemusic-playlists',
      JSON.stringify({ 'mix:1': { id: 'mix:1', title: 'Guest', tracks: [] } }),
    )
  })
  await login(a, true)
  await login(b, false)
  const lists = (page) =>
    page.evaluate(async () => (await import('/src/store.ts')).state().playlists.map((p) => p.title))
  assert.deepEqual(await lists(b), ['Guest'])
  await b.evaluate(async () => {
    const store = await import('/src/store.ts')
    store.prefer({ searches: ['abc'] })
    await store.savePlaylist({ id: 'mix:2', title: 'Second', tracks: [] })
  })
  await b.getByText('立即同步').click()
  await b.getByText(/已同步 ·/).waitFor()
  await a.getByText('立即同步').click()
  await a.getByText(/已同步 ·/).waitFor()
  assert.deepEqual(await lists(a), ['Second', 'Guest'])
  assert.deepEqual(await a.evaluate(async () => (await import('/src/store.ts')).state().searches), [
    'abc',
  ])
  await b.context().setOffline(true)
  await b.evaluate(async () => {
    await (
      await import('/src/store.ts')
    ).savePlaylist({ id: 'mix:offline', title: 'Offline', tracks: [] })
  })
  await b.getByText('立即同步').click()
  await b.getByText(/同步失败/).waitFor()
  await a.evaluate(async () => {
    await (await import('/src/store.ts')).savePlaylist({ id: 'mix:other', title: 'Other', tracks: [] })
  })
  await a.getByText('立即同步').click()
  await a.getByText(/已同步 ·/).waitFor()
  await b.context().setOffline(false)
  await b.getByText(/已同步 ·/).waitFor()
  await a.getByText('立即同步').click()
  await a.getByText(/已同步 ·/).waitFor()
  assert.deepEqual((await lists(a)).sort(), ['Guest', 'Offline', 'Other', 'Second'])
  await open(a)
  await a.getByText(/已同步 ·/).waitFor()
  assert.deepEqual((await lists(a)).sort(), ['Guest', 'Offline', 'Other', 'Second'])
  await a.getByText('退出登录').click()
  await a.getByText('退出所有设备').click()
  await a.getByText(/已切回/).waitFor()
  assert.deepEqual(await lists(a), ['Guest'])
  assert.deepEqual(await a.evaluate(async () => (await import('/src/store.ts')).state().searches), [])
  await b.getByText('立即同步').click()
  await b.getByText(/登录已失效/).waitFor()
  assert.deepEqual(await lists(b), [])
  console.log('2-device smoke passed')
} catch (e) {
  for (const ctx of browser.contexts())
    for (const p of ctx.pages()) console.log((await p.locator('body').innerText()).slice(-400))
  throw e
} finally {
  await browser.close()
  svc.close()
  await vite.close()
}
