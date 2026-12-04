import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { createServer as httpServer } from 'node:http'
import { connect, createServer as tcpServer, type Server } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { launchApp, newProfile } from './app'

const fixtureHost = 'calendar-proxy-fixture.invalid'
const davHost = 'synology-proxy-fixture.local'
const username = 'proxy-fixture'
const password = 'fixture:pass'
const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture port')
  return address.port
}

/** A local SOCKS5 fixture that only accepts the configured test host and bridges to its loopback origin. */
function socksFixture(port: number) {
  let authenticated = 0
  let forwarded = 0
  const server = tcpServer((socket) => {
    let buffered = Buffer.alloc(0)
    let step = 'hello'
    socket.on('error', () => {})
    const read = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      if (step === 'hello') {
        if (buffered.length < 2 || buffered.length < 2 + buffered[1]) return
        if (buffered[0] !== 5 || !buffered.subarray(2, 2 + buffered[1]).includes(2)) {
          socket.end(Buffer.from([5, 255]))
          return
        }
        buffered = buffered.subarray(2 + buffered[1])
        step = 'login'
        socket.write(Buffer.from([5, 2]))
      }
      if (step === 'login') {
        if (buffered.length < 2 || buffered.length < 3 + buffered[1]) return
        const userEnd = 2 + buffered[1]
        const passEnd = userEnd + 1 + buffered[userEnd]
        if (buffered.length < passEnd) return
        if (buffered[0] !== 1 || buffered.subarray(2, userEnd).toString() !== username ||
          buffered.subarray(userEnd + 1, passEnd).toString() !== password) {
          socket.end(Buffer.from([1, 1]))
          return
        }
        authenticated++
        buffered = buffered.subarray(passEnd)
        step = 'connect'
        socket.write(Buffer.from([1, 0]))
      }
      if (step !== 'connect' || buffered.length < 5) return
      if (buffered[0] !== 5 || buffered[1] !== 1 || buffered[3] !== 3) {
        socket.destroy()
        return
      }
      const hostEnd = 5 + buffered[4]
      if (buffered.length < hostEnd + 2) return
      if (buffered.subarray(5, hostEnd).toString() !== fixtureHost || buffered.readUInt16BE(hostEnd) !== 80) {
        socket.destroy()
        return
      }
      socket.removeListener('data', read)
      const origin = connect(port, '127.0.0.1')
      origin.on('error', () => socket.destroy())
      socket.once('close', () => origin.destroy())
      origin.once('connect', () => {
        forwarded++
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]))
        if (buffered.length > hostEnd + 2) origin.write(buffered.subarray(hostEnd + 2))
        socket.pipe(origin).pipe(socket)
      })
    }
    socket.on('data', read)
  })
  return { server, counts: () => ({ authenticated, forwarded }) }
}

const addFeed = (page: Page, pathname: string) => page.evaluate(async (path) => {
  const result = await window.imokecal.subscriptions.add(`http://calendar-proxy-fixture.invalid/${path}.ics`, path)
  return result.name
}, pathname)

test('saves HTTP credentials in Network settings and actually routes requests through HTTP, SOCKS5 and PAC', async () => {
  const requests: { path: string; authorization?: string }[] = []
  const probeAgents: (string | undefined)[] = []
  let pacLoads = 0
  let httpPort = 0
  const davReads: { method: string; authorization?: string }[] = []
  const server = httpServer((request, response) => {
    const path = request.url ?? ''
    if (path === '/proxy.pac') {
      pacLoads++
      response.setHeader('Content-Type', 'application/x-ns-proxy-autoconfig')
      response.end(`function FindProxyForURL(url, host) {
        return host === "${fixtureHost}" || host === "${davHost}" ? "PROXY 127.0.0.1:${httpPort}" : "DIRECT";
      }`)
      return
    }
    if (path === `http://${davHost}/dav` || path.startsWith(`http://${davHost}/dav/`)) {
      davReads.push({ method: request.method ?? '', authorization: request.headers.authorization })
      const collection = request.method === 'PROPFIND' ? [
        '<D:response><D:href>/dav/calendar/</D:href><D:propstat><D:prop>',
        '<D:resourcetype><D:collection/><C:calendar/></D:resourcetype>',
        '<D:displayname>CalDAV fixture</D:displayname>',
        '<C:supported-calendar-component-set><C:comp name="VEVENT"/></C:supported-calendar-component-set>',
        '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>'
      ].join('') : ''
      response.writeHead(207, { 'Content-Type': 'application/xml' }).end(
        `<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${collection}</D:multistatus>`
      )
      return
    }
    requests.push({ path, authorization: request.headers['proxy-authorization'] })
    if (/\/(?:probe|pac-check)$/.test(path)) probeAgents.push(request.headers['user-agent'])
    if (/\/(?:http(?:-reopened)?\.ics|probe)$/.test(path) && request.headers['proxy-authorization'] !== authorization) {
      response.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="fixture"' }).end()
    } else if (path.endsWith('/probe')) {
      response.writeHead(204).end()
    } else if (path.endsWith('/unavailable')) {
      response.writeHead(503).end()
    } else {
      response.writeHead(200, { 'Content-Type': 'text/calendar' }).end(ics)
    }
  })
  httpPort = await listen(server)
  const socks = socksFixture(httpPort)
  const socksPort = await listen(socks.server)
  const profile = newProfile()
  let running: Awaited<ReturnType<typeof launchApp>> | undefined
  try {
    running = await launchApp({ profile })
    const { page } = running
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Network', exact: true }).click()
    await page.getByRole('button', { name: 'Direct connection', exact: true }).click()
    await page.getByRole('button', { name: 'HTTP proxy', exact: true }).click()
    await page.getByRole('textbox', { name: 'Proxy address' }).fill('127.0.0.1')
    await page.getByRole('textbox', { name: 'Port' }).fill(String(httpPort))
    await page.getByRole('checkbox', { name: 'Proxy requires authentication' }).check()
    await page.getByLabel('Username', { exact: true }).fill(username)
    await page.getByLabel('Password', { exact: true }).fill(password)
    const customTest = page.getByRole('checkbox', { name: 'Use a custom test URL' })
    const testUrl = page.getByRole('textbox', { name: 'Test URL', exact: true })
    const testButton = page.getByRole('button', { name: 'Test connection', exact: true })
    await expect(customTest).not.toBeChecked()
    await expect(testUrl).not.toBeVisible()
    await expect(page.getByText('Default test URL https://connect.rom.miui.com/generate_204')).toHaveCount(0)
    await customTest.check()
    await testUrl.fill(`http://${fixtureHost}/unavailable`)
    await testButton.click()
    await expect(page.getByRole('alert').filter({ hasText: 'Connection test failed (HTTP 503' })).toBeVisible()
    await testUrl.fill(`http://${fixtureHost}/probe`)
    await testButton.click()
    await expect(page.getByRole('status').filter({ hasText: 'Connection succeeded (HTTP 204' })).toBeVisible()
    expect(requests).toContainEqual({ path: `http://${fixtureHost}/probe`, authorization })
    expect(await page.evaluate(() => window.imokecal.network.getProxy()))
      .toMatchObject({ config: { mode: 'direct' }, hasPassword: false, testUrl: null })
    await customTest.uncheck()
    await expect(testUrl).not.toBeVisible()
    await customTest.check()
    await expect(testUrl).toHaveValue(`http://${fixtureHost}/probe`)
    await page.getByRole('button', { name: 'Save network settings' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Saved and applied' })).toBeVisible()
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
    await testButton.click()
    await expect(page.getByRole('status').filter({ hasText: 'Connection succeeded (HTTP 204' })).toBeVisible()
    expect(await addFeed(page, 'http')).toBe('http')
    expect(requests).toContainEqual({ path: `http://${fixtureHost}/http.ics`, authorization })

    await running.close()
    running = await launchApp({ profile })
    const restored = await running.page.evaluate(() => window.imokecal.network.getProxy())
    expect(restored).toMatchObject({
      config: { mode: 'http', port: httpPort }, username, hasPassword: true, testUrl: `http://${fixtureHost}/probe`
    })
    expect(JSON.stringify(restored)).not.toContain(password)
    expect(await addFeed(running.page, 'http-reopened')).toBe('http-reopened')

    const manualSocks = await running.page.evaluate(({ port, user, pass }) => window.imokecal.network.saveProxy({
      config: { mode: 'socks5', host: '127.0.0.1', port },
      login: { username: user, password: pass }
    }), { port: socksPort, user: username, pass: password })
    expect(manualSocks).toMatchObject({ success: true })
    expect(await addFeed(running.page, 'socks')).toBe('socks')
    expect(socks.counts()).toMatchObject({ authenticated: 1, forwarded: 1 })
    expect(requests).toContainEqual({ path: '/socks.ics', authorization: undefined })

    const pacProbe = await running.page.evaluate(({ proxyUrl, checkUrl }) => window.imokecal.network.testProxy({
      config: { mode: 'pac', pacUrl: proxyUrl }, testUrl: checkUrl
    }), { proxyUrl: `http://127.0.0.1:${httpPort}/proxy.pac`, checkUrl: `http://${fixtureHost}/pac-check` })
    expect(pacProbe).toMatchObject({ success: true, status: 200 })
    expect(requests).toContainEqual({ path: `http://${fixtureHost}/pac-check`, authorization: undefined })
    const version = await running.page.evaluate(() => window.imokecal.app.getVersion())
    expect(probeAgents).toEqual(Array(3).fill(`Mozilla/5.0 (iMoke-Calendar/${version})`))
    expect(await running.page.evaluate(() => window.imokecal.network.getProxy()))
      .toMatchObject({ config: { mode: 'socks5' }, testUrl: `http://${fixtureHost}/probe` })

    const pac = await running.page.evaluate((url) => window.imokecal.network.saveProxy({
      config: { mode: 'pac', pacUrl: url }
    }), `http://127.0.0.1:${httpPort}/proxy.pac`)
    expect(pac).toMatchObject({ success: true })
    const fromPac = await addFeed(running.page, 'pac').catch((error: unknown) => {
      throw new Error(`PAC requests served by the fixture: ${pacLoads}`, { cause: error })
    })
    expect(fromPac).toBe('pac')
    expect(pacLoads).toBeGreaterThan(0)
    expect(requests).toContainEqual({ path: `http://${fixtureHost}/pac.ics`, authorization: undefined })

    const dav = await running.page.evaluate((host) => window.imokecal.auth.connectCalDav({
      provider: 'generic', serverUrl: `http://${host}/dav/`, name: 'Test CalDAV',
      username: 'user', password: 'caldav-fixture'
    }), davHost)
    expect(dav, dav.message).toMatchObject({ success: true })
    expect(davReads).toContainEqual({ method: 'PROPFIND', authorization: 'Basic ' + Buffer.from('user:caldav-fixture').toString('base64') })
  } finally {
    await running?.close()
    rmSync(profile, { recursive: true, force: true })
    socks.server.close()
    server.close()
  }
})
