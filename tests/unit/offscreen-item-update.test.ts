import { describe, it, expect, vi, beforeEach } from 'vitest'
import { applyItemUpdate } from '../../src/offscreen/index'
import type { Repository, DatabaseClient } from '../../src/offscreen/db'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('../../src/offscreen/db', () => ({
  DatabaseClient: vi.fn().mockImplementation(() => ({
    ready: vi.fn().mockResolvedValue(undefined),
    exec: vi.fn().mockResolvedValue(undefined),
    selectObjects: vi.fn().mockResolvedValue([]),
    run: vi.fn().mockResolvedValue(1),
    transaction: vi.fn().mockImplementation(async (fn: () => Promise<unknown>) => fn()),
  })),
  Repository: vi.fn().mockImplementation(() => ({
    updateItem: vi.fn().mockResolvedValue(undefined),
    enqueueJob: vi.fn().mockResolvedValue(1),
    loadIndexedEmbeddings: vi.fn().mockResolvedValue([]),
  })),
}))

vi.mock('../../src/offscreen/clip', () => ({
  loadClip: vi.fn(),
  encodeText: vi.fn(),
  encodeImage: vi.fn(),
  getBackend: vi.fn(),
  isLoaded: vi.fn(),
}))

vi.mock('../../src/offscreen/job-executor', () => ({
  executeJob: vi.fn(),
}))

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeClient(itemStatus = 'indexed', existingReindexJobs: unknown[] = []) {
  const selectObjects = vi.fn().mockImplementation((sql: string) => {
    if (sql.includes('SELECT status FROM items')) return Promise.resolve([{ status: itemStatus }])
    if (sql.includes('SELECT id FROM jobs')) return Promise.resolve(existingReindexJobs)
    return Promise.resolve([])
  })
  return {
    ready: vi.fn().mockResolvedValue(undefined),
    exec: vi.fn().mockResolvedValue(undefined),
    selectObjects,
    run: vi.fn().mockResolvedValue(1),
    transaction: vi.fn().mockImplementation(async (fn: () => Promise<unknown>) => fn()),
  } as unknown as DatabaseClient
}

function makeRepo() {
  return {
    updateItem: vi.fn().mockResolvedValue(undefined),
    enqueueJob: vi.fn().mockResolvedValue(1),
  } as unknown as Repository
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('applyItemUpdate — plain_text reindex', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient('indexed')
    repo = makeRepo()
    vi.clearAllMocks()
  })

  it('enqueues reindex when plain_text changes on indexed item', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(repo.enqueueJob).toHaveBeenCalledWith(1, 'reindex')
  })

  it('enqueues reindex when title changes on indexed item', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { title: 'new title' }, repo, client)

    expect(repo.enqueueJob).toHaveBeenCalledWith(1, 'reindex')
  })

  it('does NOT enqueue reindex when plain_text changes on pending_embedding item', async () => {
    client = makeClient('pending_embedding', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(repo.enqueueJob).not.toHaveBeenCalled()
  })

  it('does NOT enqueue reindex when plain_text changes on failed item', async () => {
    client = makeClient('failed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(repo.enqueueJob).not.toHaveBeenCalled()
  })

  it('does NOT enqueue duplicate reindex when one already pending', async () => {
    client = makeClient('indexed', [{ id: 99 }])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(repo.enqueueJob).not.toHaveBeenCalled()
  })

  it('does NOT enqueue reindex when only other fields change', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { tags_json: '["a"]' }, repo, client)

    expect(repo.enqueueJob).not.toHaveBeenCalled()
  })

  it('does NOT enqueue reindex when status field is also being set', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text', status: 'failed' }, repo, client)

    expect(repo.enqueueJob).not.toHaveBeenCalled()
  })

  it('always calls updateItem regardless of reindex decision', async () => {
    client = makeClient('pending_embedding', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(repo.updateItem).toHaveBeenCalledWith(1, { plain_text: 'new text' })
  })

  it('calls updateItem without transaction for non-reindex fields', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { tags_json: '["a"]' }, repo, client)

    expect(client.transaction).not.toHaveBeenCalled()
    expect(repo.updateItem).toHaveBeenCalledWith(1, { tags_json: '["a"]' })
  })

  it('wraps in transaction when title or plain_text changes', async () => {
    client = makeClient('indexed', [])
    repo = makeRepo()

    await applyItemUpdate(1, { plain_text: 'new text' }, repo, client)

    expect(client.transaction).toHaveBeenCalled()
  })
})
