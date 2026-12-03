import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOCAL_OUTLOOK_SOURCE_PREFIX, type LocalOutlookCalendar } from '@shared/ipc-contract'
import { MAX_ICS_SIZE_BYTES } from '../ics/parse-ics'
import { mt } from '../i18n-main'

export function isLocalOutlookSource(source: string): boolean {
  return source.startsWith(LOCAL_OUTLOOK_SOURCE_PREFIX)
}

export function localOutlookSource(storeId: unknown): string {
  if (typeof storeId !== 'string' || !/^(?:[0-9a-f]{2}){1,4096}$/i.test(storeId)) {
    throw new Error(mt('outlook.calendarUnavailable'))
  }
  return LOCAL_OUTLOOK_SOURCE_PREFIX + storeId.toUpperCase()
}

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
try { $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') }
catch { exit 10 }
try {
  $session = $outlook.Session
  $accounts = @(
    foreach ($account in $session.Accounts) {
      if ([int]$account.AccountType -ne 0) { continue } # olExchange
      $store = $account.DeliveryStore
      if ($null -eq $store) { continue }
      [pscustomobject]@{ id = [string]$store.StoreID; name = [string]$account.DisplayName; email = [string]$account.SmtpAddress }
    }
  )
  if ($request.mode -eq 'list') {
      ConvertTo-Json -InputObject $accounts -Compress
      exit 0
  }
  if (-not ($accounts.id -contains $request.storeId)) { exit 11 }
  $store = $session.GetStoreFromID($request.storeId)
  $calendar = $store.GetDefaultFolder(9) # olFolderCalendar
  if ($calendar.Items.Count -eq 0) {
    $empty = @('BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//imokecal-desktop//Local Outlook//EN','END:VCALENDAR','') -join [Environment]::NewLine
    [IO.File]::WriteAllText($request.path, $empty, [Text.UTF8Encoding]::new($false))
  } else {
    $exporter = $calendar.GetCalendarExporter()
    $exporter.CalendarDetail = 2 # olFullDetails
    $exporter.IncludeWholeCalendar = $true
    $exporter.IncludeAttachments = $false
    $exporter.IncludePrivateDetails = $true
    $exporter.SaveAsICal($request.path)
  }
} catch { exit 12 }
`

function runOutlook(request: { mode: 'list' } | { mode: 'export'; storeId: string; path: string }): Promise<string> {
  if (process.platform !== 'win32') return Promise.reject(new Error(mt('outlook.openClassic')))
  const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = Buffer.from(SCRIPT, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    let output = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(mt('outlook.timeout')))
    }, 30_000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output += chunk
      if (output.length > 256_000) {
        child.kill()
        reject(new Error(mt('outlook.exportFailed')))
      }
    })
    child.once('error', () => {
      clearTimeout(timer)
      reject(new Error(mt('outlook.openClassic')))
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(output)
      else if (code === 10) reject(new Error(mt('outlook.openClassic')))
      else if (code === 11) reject(new Error(mt('outlook.calendarUnavailable')))
      else reject(new Error(mt('outlook.exportFailed')))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
  })
}

export async function listLocalOutlookCalendars(): Promise<LocalOutlookCalendar[]> {
  const data: LocalOutlookCalendar[] = JSON.parse(await runOutlook({ mode: 'list' }))
  return data.map(({ id, name, email }) => ({
    id: localOutlookSource(id).slice(LOCAL_OUTLOOK_SOURCE_PREFIX.length),
    name,
    email
  })).filter((account, index, accounts) => accounts.findIndex((entry) => entry.id === account.id) === index)
}

export async function readLocalOutlookCalendar(source: string): Promise<string> {
  const storeId = localOutlookSource(source.slice(LOCAL_OUTLOOK_SOURCE_PREFIX.length)).slice(LOCAL_OUTLOOK_SOURCE_PREFIX.length)
  const directory = await mkdtemp(join(tmpdir(), 'imoke-outlook-'))
  const path = join(directory, 'calendar.ics')
  try {
    await runOutlook({ mode: 'export', storeId, path })
    if ((await stat(path)).size > MAX_ICS_SIZE_BYTES) throw new Error(mt('outlook.tooLarge'))
    const ics = await readFile(path)
    if (ics[0] === 0xff && ics[1] === 0xfe) return ics.subarray(2).toString('utf16le')
    return ics.toString('utf8').replace(/^\uFEFF/, '')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
