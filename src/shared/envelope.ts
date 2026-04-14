// Typed envelope for all inter-component messaging (content ↔ background ↔ offscreen ↔ panel).
// Streaming events (job progress, model download) use chrome.runtime.Port instead.

/** Routing hint. Omit (or 'background') for the service worker; 'offscreen' for the compute host. */
export type MessageTarget = 'background' | 'offscreen'

export type Envelope<T = unknown> = {
  id: string // request correlation id — used to match responses and cancel in-flight requests
  kind: string // e.g. 'save.article', 'search.query', 'job.status', 'ping'
  payload: T
  target?: MessageTarget // set by the SW when forwarding; each listener checks before handling
}
