import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sendMessage } from '../../src/shared/messaging'
import type { Envelope } from '../../src/shared/envelope'

// ─── Chrome mock ──────────────────────────────────────────────────────────────

type SendMessageFn = (msg: Envelope, callback: (response: Envelope) => void) => void
const mockSendMessage = vi.fn<SendMessageFn>()

let simulatedLastError: { message: string } | null = null

vi.stubGlobal('chrome', {
  runtime: {
    sendMessage: mockSendMessage,
    get lastError() {
      return simulatedLastError
    },
  },
})

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('sendMessage', () => {
  beforeEach(() => {
    mockSendMessage.mockReset()
    simulatedLastError = null
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves with the response envelope on success', async () => {
    const expected: Envelope<null> = { id: 'req-1', kind: 'pong', payload: null }
    mockSendMessage.mockImplementation((_msg, callback) => callback(expected))

    const result = await sendMessage('ping', null)
    expect(result).toEqual(expected)
  })

  it('sends an envelope with the correct kind and payload', async () => {
    mockSendMessage.mockImplementation((msg, callback) =>
      callback({ id: msg.id, kind: 'pong', payload: null }),
    )

    await sendMessage('ping', { value: 42 })

    const sent = mockSendMessage.mock.calls[0][0] as Envelope<{ value: number }>
    expect(sent.kind).toBe('ping')
    expect(sent.payload).toEqual({ value: 42 })
  })

  it('generates a unique UUID correlation ID per call', async () => {
    const ids: string[] = []
    mockSendMessage.mockImplementation((msg, callback) => {
      ids.push(msg.id)
      callback({ id: msg.id, kind: 'pong', payload: null })
    })

    await sendMessage('ping', null)
    await sendMessage('ping', null)

    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
    // UUID v4 format
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  it('rejects after the configured timeout with no response', async () => {
    mockSendMessage.mockImplementation(() => {
      /* never calls callback */
    })

    const promise = sendMessage('ping', null, { timeoutMs: 5_000 })
    vi.advanceTimersByTime(5_001)

    await expect(promise).rejects.toThrow('timeout')
  })

  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      sendMessage('ping', null, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(mockSendMessage).not.toHaveBeenCalled()
  })

  it('rejects when the signal is aborted after send', async () => {
    mockSendMessage.mockImplementation(() => {
      /* never calls callback */
    })

    const controller = new AbortController()
    const promise = sendMessage('ping', null, { signal: controller.signal })

    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('rejects on chrome.runtime.lastError', async () => {
    simulatedLastError = { message: 'Could not establish connection' }
    mockSendMessage.mockImplementation((_msg, callback) =>
      // Chrome invokes the callback even on error; lastError is set alongside.
      callback(undefined as unknown as Envelope),
    )

    await expect(sendMessage('ping', null)).rejects.toThrow('Could not establish connection')
  })

  it('does not reject after settling (timeout fires after response)', async () => {
    const expected: Envelope<null> = { id: 'req-1', kind: 'pong', payload: null }
    mockSendMessage.mockImplementation((_msg, callback) => callback(expected))

    const result = await sendMessage('ping', null, { timeoutMs: 5_000 })
    // Fire the timer after settling — should not throw.
    vi.advanceTimersByTime(6_000)

    expect(result).toEqual(expected)
  })
})
