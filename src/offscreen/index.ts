// Offscreen document: single compute host for SQLite Wasm, HNSW, FlexSearch, and CLIP.
// Created programmatically by the service worker — NOT declared in the manifest.
// All inference, ranking, and index mutation happens here. Implemented across M2–M6.
//
// IMPORTANT: startup code here must be idempotent — this document is torn down after
// 5 minutes of idle and re-created on the next job or query.

import type { Envelope } from '../shared/envelope'

chrome.runtime.onMessage.addListener((message: Envelope, _sender, sendResponse) => {
  // Only handle messages explicitly routed to the offscreen document.
  if (message.target !== 'offscreen') return false

  handleMessage(message)
    .then(sendResponse)
    .catch((err: Error) =>
      sendResponse({ id: message.id, kind: 'error', payload: { message: err.message } }),
    )
  return true // keep the channel open for async responses
})

async function handleMessage(message: Envelope): Promise<Envelope> {
  switch (message.kind) {
    case 'ping':
      return { id: message.id, kind: 'pong', payload: null }

    case 'backend.detect':
      return { id: message.id, kind: 'backend.detect.response', payload: await detectBackend() }

    default:
      throw new Error(`[Reverie] Offscreen: unknown message kind "${message.kind}"`)
  }
}

// ─── Backend detection ────────────────────────────────────────────────────────

type BackendInfo = {
  backend: 'webgpu' | 'wasm-threads' | 'wasm'
  crossOriginIsolated: boolean
}

async function detectBackend(): Promise<BackendInfo> {
  const isolated = crossOriginIsolated

  // WebGPU: fastest, FP32 or Q4.
  if ('gpu' in navigator) {
    try {
      const gpu = navigator.gpu as { requestAdapter(): Promise<unknown> }
      const adapter = await gpu.requestAdapter()
      if (adapter !== null) return { backend: 'webgpu', crossOriginIsolated: isolated }
    } catch {
      // WebGPU not available or adapter request failed.
    }
  }

  // WASM + SIMD + threads: requires crossOriginIsolated and SharedArrayBuffer.
  if (isolated && typeof SharedArrayBuffer !== 'undefined') {
    return { backend: 'wasm-threads', crossOriginIsolated: isolated }
  }

  // WASM single-thread: legacy fallback.
  return { backend: 'wasm', crossOriginIsolated: isolated }
}
