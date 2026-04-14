import { describe, it, expect, vi, beforeEach } from 'vitest'
import { StreamPort } from '../../src/shared/port'
import type { Envelope } from '../../src/shared/envelope'

// ─── Chrome mock ──────────────────────────────────────────────────────────────

type MessageListener = (msg: unknown) => void
type DisconnectListener = () => void

function makePort() {
  const messageListeners: MessageListener[] = []
  const disconnectListeners: DisconnectListener[] = []

  const port = {
    onMessage: {
      addListener: vi.fn((fn: MessageListener) => messageListeners.push(fn)),
    },
    onDisconnect: {
      addListener: vi.fn((fn: DisconnectListener) => disconnectListeners.push(fn)),
    },
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    // Test helpers to simulate incoming events
    _emit: (msg: unknown) => messageListeners.forEach((fn) => fn(msg)),
    _disconnect: () => disconnectListeners.forEach((fn) => fn()),
  }

  return port
}

type MockPort = ReturnType<typeof makePort>

let mockPort: MockPort
let simulatedLastError: { message: string } | undefined

beforeEach(() => {
  mockPort = makePort()
  simulatedLastError = undefined

  vi.stubGlobal('chrome', {
    runtime: {
      connect: vi.fn(() => mockPort),
      get lastError() {
        return simulatedLastError
      },
    },
  })
})

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('StreamPort constructor', () => {
  it('calls chrome.runtime.connect with the given port name', () => {
    new StreamPort('job-status')
    expect(chrome.runtime.connect).toHaveBeenCalledWith({ name: 'job-status' })
  })
})

describe('StreamPort.onMessage', () => {
  it('registers a message listener on the underlying port', () => {
    const sp = new StreamPort('test')
    const handler = vi.fn()
    sp.onMessage(handler)
    expect(mockPort.onMessage.addListener).toHaveBeenCalledWith(handler)
  })

  it('invokes the handler when the port emits a message', () => {
    const sp = new StreamPort('test')
    const handler = vi.fn()
    sp.onMessage<{ progress: number }>(handler)

    const msg: Envelope<{ progress: number }> = {
      id: 'e1',
      kind: 'job.status',
      payload: { progress: 50 },
    }
    mockPort._emit(msg)

    expect(handler).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledWith(msg)
  })

  it('supports multiple independent listeners', () => {
    const sp = new StreamPort('test')
    const h1 = vi.fn()
    const h2 = vi.fn()
    sp.onMessage(h1)
    sp.onMessage(h2)

    mockPort._emit({ id: 'e1', kind: 'ping', payload: null })

    expect(h1).toHaveBeenCalledOnce()
    expect(h2).toHaveBeenCalledOnce()
  })
})

describe('StreamPort.onDisconnect', () => {
  it('registers a disconnect listener on the underlying port', () => {
    const sp = new StreamPort('test')
    const handler = vi.fn()
    sp.onDisconnect(handler)
    expect(mockPort.onDisconnect.addListener).toHaveBeenCalledOnce()
  })

  it('calls the handler when the port disconnects (no error)', () => {
    const sp = new StreamPort('test')
    const handler = vi.fn()
    sp.onDisconnect(handler)

    mockPort._disconnect()

    expect(handler).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledWith(undefined)
  })

  it('passes the lastError message to the handler on error disconnect', () => {
    simulatedLastError = { message: 'Extension context invalidated' }
    const sp = new StreamPort('test')
    const handler = vi.fn()
    sp.onDisconnect(handler)

    mockPort._disconnect()

    expect(handler).toHaveBeenCalledWith('Extension context invalidated')
  })
})

describe('StreamPort.post', () => {
  it('sends an Envelope with the correct kind and payload', () => {
    const sp = new StreamPort('test')
    sp.post('model.download', { pct: 42 })

    expect(mockPort.postMessage).toHaveBeenCalledOnce()
    const sent = mockPort.postMessage.mock.calls[0][0] as Envelope<{ pct: number }>
    expect(sent.kind).toBe('model.download')
    expect(sent.payload).toEqual({ pct: 42 })
  })

  it('generates a unique UUID id for each posted message', () => {
    const sp = new StreamPort('test')
    sp.post('ping', null)
    sp.post('ping', null)

    const id1 = (mockPort.postMessage.mock.calls[0][0] as Envelope).id
    const id2 = (mockPort.postMessage.mock.calls[1][0] as Envelope).id
    expect(id1).not.toBe(id2)
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })
})

describe('StreamPort.disconnect', () => {
  it('calls disconnect on the underlying port', () => {
    const sp = new StreamPort('test')
    sp.disconnect()
    expect(mockPort.disconnect).toHaveBeenCalledOnce()
  })
})
