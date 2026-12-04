import { app } from 'electron'

/** The four-part public release version, with the npm SemVer as a fallback. */
export function releaseVersion(): string {
  return (typeof __IMOKECAL_RELEASE_VERSION__ === 'string' && __IMOKECAL_RELEASE_VERSION__) || app.getVersion()
}

export function appUserAgent(): string {
  return `Mozilla/5.0 (iMoke-Calendar/${releaseVersion()})`
}
