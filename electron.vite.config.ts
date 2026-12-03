import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * OAuth client ids for an official build, from the release workflow's secrets
 * (see docs/deployment-guide.md). Empty in a build from source, which then
 * reads its own from imokecal.env or .env (src/main/load-credentials.ts).
 */
const oauthDefines = {
  __IMOKECAL_GOOGLE_CLIENT_ID__: JSON.stringify(process.env.IMOKECAL_GOOGLE_CLIENT_ID ?? ''),
  __IMOKECAL_GOOGLE_CLIENT_SECRET__: JSON.stringify(process.env.IMOKECAL_GOOGLE_CLIENT_SECRET ?? ''),
  __IMOKECAL_MICROSOFT_CLIENT_ID__: JSON.stringify(process.env.IMOKECAL_MICROSOFT_CLIENT_ID ?? '')
}

export default defineConfig({
  main: {
    define: {
      ...oauthDefines,
      __IMOKECAL_RELEASE_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).shortVersion ?? '')
    },
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@main': resolve('src/main'),
        '@shared': resolve('src/shared')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@preload': resolve('src/preload'),
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
