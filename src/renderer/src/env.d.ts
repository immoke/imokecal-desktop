/// <reference types="vite/client" />
import type { ImokecalAPI } from '@shared/ipc-contract'

declare global {
  interface Window {
    imokecal?: ImokecalAPI
  }
}
