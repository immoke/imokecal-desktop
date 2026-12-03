import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test } from '@playwright/test'
import { launchApp, type RunningApp } from './app'

test('the toolbar refreshes all configured feeds or just the selected calendar', async () => {
  const requests: string[] = []
  let responseStatus = 200
  let waitForRelease: Promise<void> | undefined
  let releaseResponse: (() => void) | undefined
  const server = createServer(async (req, res) => {
    requests.push(req.url ?? '')
    await waitForRelease
    res.statusCode = responseStatus
    res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')
  })
  let running: RunningApp | undefined
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Calendar test server did not open a TCP port')
    const base = `http://127.0.0.1:${address.port}`
    running = await launchApp()
    const { page } = running
    await page.evaluate(async (url) => {
      await window.imokecal.settings.set('locale', 'zh-CN')
      await window.imokecal.settings.set('theme', 'dark')
      await window.imokecal.subscriptions.add(`${url}/first.ics`, 'First online calendar')
      await window.imokecal.subscriptions.add(`${url}/second.ics`, 'Second online calendar')
    }, base)
    await page.reload()

    const header = page.getByRole('banner')
    const sync = header.getByRole('button', { name: '立即同步', exact: true })
    const choose = header.getByRole('button', { name: '同步指定账户或订阅', exact: true })
    await expect(sync).toBeEnabled()
    await choose.click()
    await expect(header.getByRole('button', { name: 'Second online calendar', exact: true })).toBeVisible()
    requests.length = 0
    await header.getByRole('button', { name: 'First online calendar', exact: true }).click()
    await expect(page.getByText('同步完成', { exact: true })).toBeVisible()
    const success = page.locator('[data-sonner-toast][data-type="success"]')
    await expect(success.locator('[data-title]')).toHaveCSS('color', 'rgb(219, 222, 225)')
    await expect(success.locator('[data-description]')).toHaveCSS('color', 'rgb(232, 232, 232)')
    expect(requests).toEqual(['/first.ics'])
    // On a smaller window the notification covers the button and can pause
    // while the pointer remains over it.
    await page.mouse.move(10, 100)
    await expect(success).toBeHidden({ timeout: 12_000 })

    requests.length = 0
    waitForRelease = new Promise<void>((resolve) => { releaseResponse = resolve })
    await sync.click()
    const syncing = header.getByRole('button', { name: '正在同步…', exact: true })
    await expect(syncing).toBeDisabled()
    await expect(syncing).toHaveCSS('opacity', '1')
    await expect(syncing).toHaveCSS('color', 'rgb(255, 255, 255)')
    releaseResponse?.()
    await expect.poll(() => [...requests].sort()).toEqual(['/first.ics', '/second.ics'])
    await expect(sync).toBeEnabled()
    await expect(success).toBeVisible()
    await page.mouse.move(10, 100)
    await expect(success).toBeHidden({ timeout: 12_000 })

    responseStatus = 503
    await sync.click()
    await expect(page.getByText('同步失败', { exact: true })).toBeVisible()
    const error = page.locator('[data-sonner-toast][data-type="error"]')
    await expect(error.locator('[data-title]')).toHaveCSS('color', 'rgb(219, 222, 225)')
    await expect(error.locator('[data-description]')).toHaveCSS('color', 'rgb(232, 232, 232)')
    const sidebar = page.getByRole('complementary')
    await sidebar.getByRole('button', { name: 'Second online calendar 的更多选项', exact: true }).click()
    await page.getByRole('menuitem', { name: '取消订阅', exact: true }).click()
    const unsubscribe = page.getByRole('dialog', { name: '删除日历', exact: true })
    await expect(unsubscribe.getByText('取消订阅“Second online calendar”？')).toBeVisible()
    await unsubscribe.getByRole('button', { name: '取消订阅', exact: true }).click()
    await expect(sidebar.getByText('Second online calendar', { exact: true })).toHaveCount(0)
    expect(running.errors).toEqual([])
  } finally {
    releaseResponse?.()
    try {
      await running?.close()
    } finally {
      server.close()
    }
  }
})
