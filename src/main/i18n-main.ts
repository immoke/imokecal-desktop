/**
 * Minimal main-process localization for the handful of user-visible strings that
 * live outside the renderer: the tray menu, OAuth callback pages, notifications
 * and sync status text. The renderer owns the full i18next catalog.
 */
import { getDatabase } from './db/database'
import { SettingsRepo } from './db/repos/settings-repo'
import { isAppLocale, type AppLocale } from '@shared/settings-contract'

let currentLocale: AppLocale = 'en'

const STRINGS: Record<AppLocale, Record<string, string>> = {
  en: {
    'outlook.openClassic': "Open classic Outlook and sign in to Microsoft 365 before reading the local calendar.",
    'outlook.calendarUnavailable': "The selected Outlook calendar is unavailable in this profile.",
    'outlook.exportFailed': "Could not read the calendar from classic Outlook.",
    'outlook.timeout': "Reading the calendar from Outlook timed out.",
    'outlook.tooLarge': "The Outlook calendar is too large to import.",
    'tray.openMain': 'Open calendar',
    'tray.agenda': 'Upcoming',
    'tray.menu': 'Calendar tray menu',
    'tray.quit': 'Quit',
    'tray.stillRunningTitle': 'imokecal-desktop is still running',
    'tray.stillRunningBody': 'Reminders will still ring. Click the tray icon for upcoming events and tasks, or open the full calendar from the tray menu.',
    'notify.taskDue': 'Task due {date} at {time}',
    'notify.now': 'Starting now',
    'notify.inMinutes': 'In {n} min, at {time}',
    'notify.todayAt': 'Today at {time}',
    'notify.tomorrowAt': 'Tomorrow at {time}',
    'notify.onDateAt': '{date} at {time}',
    'notify.today': 'Today',
    'notify.tomorrow': 'Tomorrow',
    'notify.onDate': '{date}',
    'update.readyTitle': 'imokecal-desktop {version} is ready',
    'update.portableBody': 'This installation needs the full portable package.',
    'update.incrementalBody': 'Download {size}. The updater will replace the application file, then reopen the calendar.',
    'update.downloadFull': 'Download portable package',
    'update.install': 'Download and update',
    'update.later': 'Later',
    'update.upToDate': 'You have the latest version.',
    'update.failed': 'The update could not be prepared. Check the connection and try again.',
    'update.inProgress': 'An update is being installed. The calendar will reopen when it finishes.',
    'update.portableOnly': 'Online updates run in the Windows portable build.',
    'sync.done': 'Sync complete: pulled {pulled}, pushed {pushed}',
    'sync.errors': 'Sync finished with {count} error(s)',
    'sync.sourceUnavailable': 'This account or subscription is no longer available to sync',
    'oauth.google.success': 'Google Calendar connected!',
    'oauth.microsoft.success': 'Microsoft Outlook / 365 connected!',
    'oauth.account': 'Account: {detail}',
    'oauth.canClose': 'You can close this browser tab and return to imokecal-desktop.',
    'oauth.stateError': 'Authentication error: invalid state or code',
    'oauth.google.failed': 'Google sign-in failed: {error}',
    'oauth.microsoft.failed': 'Microsoft sign-in failed: {error}',
    'oauth.canCloseShort': 'You can close this tab.',
    'oauth.profileFailed': 'Signed in, but your account details could not be read (HTTP {status}). Please try again.',
    'oauth.timeout.google': 'Google authentication timed out (5 minutes). Please try again.',
    'oauth.timeout.microsoft': 'Microsoft authentication timed out (5 minutes). Please try again.',
    'startup.dbFailedTitle': 'imokecal-desktop could not open your calendar',
    'startup.dbFailedBody': 'The database {path} could not be opened, so imokecal-desktop will close.',
    'startup.dbFailedLog': 'The log has the details: {path}',
    'startup.dbNewerBody':
      'The database {path} was last used by a newer version of imokecal-desktop (data version {version}; this version reads up to {known}). This version will not open it, so that nothing in it is changed. Install the newer imokecal-desktop again to use it.'
  },
  'zh-CN': {
    'notify.taskDue': '任务到期时间 {date} {time}',
    'outlook.openClassic': "请打开经典版 Outlook 并登录 Microsoft 365，然后读取本机日历。",
    'outlook.calendarUnavailable': "当前 Outlook 配置中找不到所选日历。",
    'outlook.exportFailed': "无法从经典版 Outlook 读取日历。",
    'outlook.timeout': "读取 Outlook 日历超时。",
    'outlook.tooLarge': "Outlook 日历太大，无法导入。",
    'tray.openMain': '查看日历',
    'tray.agenda': '最近日程',
    'tray.menu': '日历托盘菜单',
    'tray.quit': '退出',
    'tray.stillRunningTitle': 'imokecal-desktop 仍在运行',
    'tray.stillRunningBody': '提醒仍会响起。点击托盘图标可查看最近的日程和任务，也可从托盘菜单打开完整日历。',
    'notify.now': '现在开始',
    'notify.inMinutes': '{n} 分钟后，{time}',
    'notify.todayAt': '今天 {time}',
    'notify.tomorrowAt': '明天 {time}',
    'notify.onDateAt': '{date} {time}',
    'notify.today': '今天',
    'notify.tomorrow': '明天',
    'notify.onDate': '{date}',
    'update.readyTitle': 'imokecal-desktop {version} 已准备就绪',
    'update.portableBody': '当前版本需要下载完整绿色包。',
    'update.incrementalBody': '本次下载 {size}。下载完成后，更新器会接管、替换程序文件并重新打开日历。',
    'update.downloadFull': '下载完整绿色包',
    'update.install': '下载并更新',
    'update.later': '稍后',
    'update.upToDate': '已是最新版本。',
    'update.failed': '无法准备更新，请检查网络后重试。',
    'update.inProgress': '正在安装更新，完成后会重新打开日历。',
    'update.portableOnly': '在线更新适用于 Windows 绿色版。',
    'sync.done': '同步完成：下载 {pulled} 项，上传 {pushed} 项',
    'sync.errors': '同步时出现 {count} 个错误',
    'sync.sourceUnavailable': '此账户或订阅当前无法同步',
    'oauth.google.success': '已连接 Google Calendar！',
    'oauth.microsoft.success': '已连接 Microsoft Outlook / 365！',
    'oauth.account': '账户：{detail}',
    'oauth.canClose': '可以关闭此浏览器标签页并返回 imokecal-desktop。',
    'oauth.stateError': '身份验证失败：状态或授权码无效',
    'oauth.google.failed': 'Google 登录失败：{error}',
    'oauth.microsoft.failed': 'Microsoft 登录失败：{error}',
    'oauth.canCloseShort': '可以关闭此标签页。',
    'oauth.profileFailed': '已登录，但无法读取账户信息（HTTP {status}）。请重试。',
    'oauth.timeout.google': 'Google 身份验证已超时（5 分钟）。请重试。',
    'oauth.timeout.microsoft': 'Microsoft 身份验证已超时（5 分钟）。请重试。',
    'startup.dbFailedTitle': 'imokecal-desktop 无法打开你的日历',
    'startup.dbFailedBody': '无法打开数据库 {path}，imokecal-desktop 将退出。',
    'startup.dbFailedLog': '详情见日志：{path}',
    'startup.dbNewerBody':
      '数据库 {path} 上次由较新的 imokecal-desktop 使用（数据版本 {version}，当前仅支持到 {known}）。为保护数据，本版本不会打开它。请使用较新的 imokecal-desktop。'
  }
}

export function setMainLocale(locale: string): void {
  if (isAppLocale(locale)) currentLocale = locale
}

export function getMainLocale(): AppLocale {
  return currentLocale
}

/** Load the locale - the chosen one, else the computer's (call once after DB init). */
export function loadMainLocaleFromDb(): void {
  try {
    setMainLocale(new SettingsRepo(getDatabase()).getSetting('locale'))
  } catch {
    // keep default
  }
}

export function mt(key: string, vars?: Record<string, string | number>): string {
  let s = STRINGS[currentLocale][key] ?? STRINGS.en[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      // A function, so a `$&` or `$1` in the value is text, not a replacement pattern.
      s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), () => String(v))
    }
  }
  return s
}
