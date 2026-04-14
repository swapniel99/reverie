// Typed sendMessage wrapper for the Reverie message bus.
// Wraps chrome.runtime.sendMessage with correlation IDs, timeout, and AbortSignal cancellation.

import type { Envelope } from './envelope'

export interface SendOptions {
  /** How long to wait for a response before rejecting. Default: 30 000 ms. */
  timeoutMs?: number
  /** Cancel the in-flight request when this signal fires. */
  signal?: AbortSignal
}

/**
 * Send a typed message to the extension's service worker and await a typed response.
 * The service worker is responsible for routing to the offscreen document when needed.
 *
 * @throws DOMException('AbortError') if the signal fires before a response arrives
 * @throws Error if no response arrives within timeoutMs
 * @throws Error on chrome.runtime.lastError (e.g. receiving end does not exist)
 */
export async function sendMessage<TResponse = unknown, TPayload = unknown>(
  kind: string,
  payload: TPayload,
  options: SendOptions = {},
): Promise<Envelope<TResponse>> {
  const { timeoutMs = 30_000, signal } = options

  if (signal?.aborted) {
    throw new DOMException('Aborted before send', 'AbortError')
  }

  const id = crypto.randomUUID()
  const envelope: Envelope<TPayload> = { id, kind, payload }

  return new Promise<Envelope<TResponse>>((resolve, reject) => {
    let settled = false

    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn()
    }

    const timer = setTimeout(
      () =>
        settle(() =>
          reject(new Error(`[Reverie] Message timeout: kind="${kind}" id="${id}"`)),
        ),
      timeoutMs,
    )

    const onAbort = () =>
      settle(() => reject(new DOMException('Message aborted', 'AbortError')))

    signal?.addEventListener('abort', onAbort, { once: true })

    chrome.runtime.sendMessage(envelope, (response: Envelope<TResponse>) => {
      settle(() => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
          return
        }
        resolve(response)
      })
    })
  })
}
