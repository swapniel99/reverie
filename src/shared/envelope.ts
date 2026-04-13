// Typed envelope for all inter-component messaging (content ↔ background ↔ offscreen ↔ panel).
// Streaming events (job progress, model download) use chrome.runtime.Port instead.

export type Envelope<T = unknown> = {
  id: string // request correlation id — used to match responses and cancel in-flight requests
  kind: string // e.g. 'save.article', 'search.query', 'job.status', 'ping'
  payload: T
}
