// StreamPort: typed wrapper around chrome.runtime.Port for streaming events.
// Used for long-running notifications: job progress, model download progress.
// The service worker manages the other end via chrome.runtime.onConnect.

import type { Envelope } from './envelope'

/**
 * Consumer-side streaming port. Connect from an extension page (panel, options).
 * The service worker pushes Envelope messages over the port.
 *
 * Usage:
 *   const port = new StreamPort('job-status')
 *   port.onMessage<JobStatusPayload>(msg => { ... })
 *   // later:
 *   port.disconnect()
 */
export class StreamPort {
  private readonly port: chrome.runtime.Port

  constructor(name: string) {
    this.port = chrome.runtime.connect({ name })
  }

  onMessage<T>(handler: (msg: Envelope<T>) => void): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.port.onMessage.addListener(handler as (msg: any) => void)
  }

  onDisconnect(handler: (reason?: string) => void): void {
    this.port.onDisconnect.addListener(() => {
      handler(chrome.runtime.lastError?.message)
    })
  }

  post<T>(kind: string, payload: T): void {
    const msg: Envelope<T> = { id: crypto.randomUUID(), kind, payload }
    this.port.postMessage(msg)
  }

  disconnect(): void {
    this.port.disconnect()
  }
}
