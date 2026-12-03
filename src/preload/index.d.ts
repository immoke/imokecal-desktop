import { ImokecalAPI } from '@shared/ipc-contract'

declare global {
  interface Window {
    imokecal: ImokecalAPI
  }
}
