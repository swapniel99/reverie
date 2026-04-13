import { describe, it, expect } from 'vitest'
import type { Envelope } from '../../src/shared/envelope'

describe('Envelope', () => {
  it('satisfies the shape contract', () => {
    const env: Envelope<{ value: number }> = {
      id: 'req-123',
      kind: 'test.event',
      payload: { value: 42 },
    }
    expect(env.id).toBe('req-123')
    expect(env.kind).toBe('test.event')
    expect(env.payload.value).toBe(42)
  })

  it('accepts unknown payload via the default generic', () => {
    const env: Envelope = { id: 'req-456', kind: 'ping', payload: null }
    expect(env.payload).toBeNull()
  })
})
