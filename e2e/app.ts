import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface RunningApp {
  app: ElectronApplication
  page: Page
  /** Uncaught errors the renderer threw. */
  errors: string[]
  close: () => Promise<void>
}

/**
 * The built app on a fresh profile, in a fixed zone (Asia/Bangkok, UTC+7
 * all year) so times read the same on every machine. On Linux without a display
 * (CI) run it under xvfb-run.
 *
 * A fresh profile opens on the first-run welcome; it is marked done unless a
 * test asks to see it (`{ welcome: true }`). A test that relaunches passes its
 * own `profile` (from `newProfile()`), which closing leaves for it to remove.
 */
export async function launchApp(
  options: { welcome?: boolean; args?: string[]; profile?: string; useDefaultView?: boolean; observeTray?: boolean; relaunchDuringStartup?: boolean } = {}
): Promise<RunningApp> {
  const profile = options.profile ?? newProfile()
  let entry = join(__dirname, '..', 'out', 'main', 'index.js')
  if (options.observeTray || options.relaunchDuringStartup) {
    const capture = join(profile, 'observe-app.cjs')
    const observeTray = options.observeTray ? `
      const original = Tray.prototype.setToolTip;
      Tray.prototype.setToolTip = function(label) {
        globalThis.imokecalTestTray = this;
        return original.call(this, label);
      };
    ` : ''
    const relaunch = options.relaunchDuringStartup ? `
      const whenReady = app.whenReady.bind(app);
      app.whenReady = () => whenReady().then(() => {
        for (let i = 0; i < 3; i++) app.emit('second-instance', {}, [process.execPath], process.cwd(), {});
      });
    ` : ''
    writeFileSync(capture, `
      const { app, Tray } = require('electron');
      ${observeTray}
      ${relaunch}
      require(${JSON.stringify(entry)});
    `)
    entry = capture
  }
  const app = await electron.launch({
    // CI runners cannot start Chromium's OS sandbox for an unpacked Electron
    // (no setuid helper, user namespaces restricted); the window sandboxes stay.
    args: [
      entry,
      ...(process.env.CI && process.platform === 'linux' ? ['--no-sandbox'] : []),
      // Command-line arguments as the OS would pass them, e.g. a file to open.
      ...(options.args ?? [])
    ],
    // A fixed locale as well: a new profile takes its clock and first day of
    // the week from the computer, and the tests read times as 24-hour.
    env: {
      ...process.env,
      IMOKECAL_USER_DATA_DIR: profile,
      TZ: 'Asia/Bangkok',
      LANG: 'en_GB.UTF-8',
      LANGUAGE: 'en_GB',
      LC_ALL: 'en_GB.UTF-8'
    }
  })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.waitForLoadState('domcontentloaded')
  if (!options.welcome) {
    await page.waitForFunction(() => Boolean(window.imokecal?.settings))
    await page.evaluate(async () => {
      const settings = window.imokecal.settings
      await settings.set('locale', 'en')
      if (!(await settings.get('welcomeDone'))) {
        await settings.set('timeFormat', '24h')
        await settings.set('dateFormat', 'dd/MM/yyyy')
        await settings.set('firstDayOfWeek', 1)
        await settings.set('welcomeDone', true)
      }
    })
    if (!options.useDefaultView) {
      // Older scenarios exercise the week grid; startup-view tests opt out.
      await page.evaluate(() => window.imokecal.settings.set('defaultView', 'week'))
    }
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
  }
  return {
    app,
    page,
    errors,
    close: async () => {
      await app.close()
      if (!options.profile) rmSync(profile, { recursive: true, force: true })
    }
  }
}

/** An empty profile directory, for a test that launches the app more than once. */
export function newProfile(): string {
  return mkdtempSync(join(tmpdir(), 'imokecal-e2e-'))
}
