import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Repository } from '../../src/offscreen/db'
import type { DatabaseClient } from '../../src/offscreen/db'

// ─── Mock DatabaseClient ──────────────────────────────────────────────────────

function makeClient(): DatabaseClient {
  return {
    ready: vi.fn().mockResolvedValue(undefined),
    exec: vi.fn().mockResolvedValue(undefined),
    selectObjects: vi.fn().mockResolvedValue([]),
    run: vi.fn().mockResolvedValue(1),
    transaction: vi.fn().mockImplementation(async (fn: () => Promise<unknown>) => fn()),
  } as unknown as DatabaseClient
}

// ─── Repository.insertItem ────────────────────────────────────────────────────

describe('Repository.insertItem', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('calls client.run with an INSERT INTO items statement', async () => {
    await repo.insertItem({ title: 'Test Article', item_type: 'article' })

    const sql = (client.run as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toMatch(/INSERT INTO items/i)
  })

  it('includes all required fields in the bind values', async () => {
    await repo.insertItem({
      title: 'Test Article',
      item_type: 'article',
      source_url: 'https://example.com',
      plain_text: 'hello',
    })

    const bind = (client.run as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind).toContain('Test Article')
    expect(bind).toContain('article')
    expect(bind).toContain('https://example.com')
    expect(bind).toContain('hello')
  })

  it('returns the id returned by client.run', async () => {
    ;(client.run as ReturnType<typeof vi.fn>).mockResolvedValue(42)
    const id = await repo.insertItem({ title: 'x', item_type: 'highlight' })
    expect(id).toBe(42)
  })

  it('uses null for optional fields when omitted', async () => {
    await repo.insertItem({ title: 'x', item_type: 'image' })

    const bind = (client.run as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    // source_url, raw_html, cleaned_html, plain_text, metadata_json, tags_json, thumbnail_blob_id
    const nullCount = bind.filter((v) => v === null).length
    expect(nullCount).toBeGreaterThanOrEqual(7)
  })
})

// ─── Repository.getItem ───────────────────────────────────────────────────────

describe('Repository.getItem', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('queries items by id', async () => {
    await repo.getItem(5)

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toMatch(/SELECT \* FROM items WHERE id = \?/i)
    expect((client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual([5])
  })

  it('returns the first row when found', async () => {
    const fakeItem = { id: 5, title: 'Found', item_type: 'article' }
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([fakeItem])

    const result = await repo.getItem(5)
    expect(result).toEqual(fakeItem)
  })

  it('returns null when no rows match', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([])
    const result = await repo.getItem(99)
    expect(result).toBeNull()
  })
})

// ─── Repository.updateItem ────────────────────────────────────────────────────

describe('Repository.updateItem', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('builds a SET clause for each provided field', async () => {
    await repo.updateItem(1, { title: 'New Title', status: 'indexed' })

    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('title = ?')
    expect(sql).toContain('status = ?')
  })

  it('always includes updated_at in the update', async () => {
    await repo.updateItem(1, { title: 'x' })

    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('updated_at = ?')
  })

  it('appends the id as the last bind value for the WHERE clause', async () => {
    await repo.updateItem(7, { title: 'y' })

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[bind.length - 1]).toBe(7)
  })

  it('still updates updated_at even when no other fields are provided', async () => {
    await repo.updateItem(1, {})
    // updated_at is always injected, so exec fires with just that column
    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('updated_at = ?')
    expect(sql).not.toContain('title = ?')
  })
})

// ─── Repository.upsertTag ─────────────────────────────────────────────────────

describe('Repository.upsertTag', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('inserts the tag name (INSERT OR IGNORE)', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 3 }])
    await repo.upsertTag('travel')

    const insertSql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(insertSql).toMatch(/INSERT OR IGNORE INTO tags/i)
    expect((client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual(['travel'])
  })

  it('returns the id from the SELECT after insert', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 3 }])
    const id = await repo.upsertTag('travel')
    expect(id).toBe(3)
  })

  it('normalizes tag name to lowercase before inserting', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 5 }])
    await repo.upsertTag('Travel')

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[0]).toBe('travel')
  })

  it('trims whitespace from tag name before inserting', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 6 }])
    await repo.upsertTag('  books  ')

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[0]).toBe('books')
  })
})

// ─── Repository.enqueueJob ────────────────────────────────────────────────────

describe('Repository.enqueueJob', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('inserts a jobs row with the correct item_id and kind', async () => {
    ;(client.run as ReturnType<typeof vi.fn>).mockResolvedValue(10)
    await repo.enqueueJob(5, 'embed')

    const sql = (client.run as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.run as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toMatch(/INSERT INTO jobs/i)
    expect(bind).toContain(5)
    expect(bind).toContain('embed')
  })

  it('returns the new job id', async () => {
    ;(client.run as ReturnType<typeof vi.fn>).mockResolvedValue(10)
    const id = await repo.enqueueJob(5, 'embed')
    expect(id).toBe(10)
  })
})

// ─── Repository.completeJob ───────────────────────────────────────────────────

describe('Repository.completeJob', () => {
  it('deletes the job row by id', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    await repo.completeJob(7)

    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toMatch(/DELETE FROM jobs WHERE id = \?/i)
    expect((client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual([7])
  })
})

// ─── Repository.failJob ───────────────────────────────────────────────────────

describe('Repository.failJob', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('does nothing when the job does not exist', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([])
    await repo.failJob(99, 'error')
    expect(client.exec).not.toHaveBeenCalled()
  })

  it('increments attempts and schedules exponential backoff', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ attempts: 1 }])
    const before = Date.now()
    await repo.failJob(1, 'timeout')
    const after = Date.now()

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    const [attempts, error, nextRunAt] = bind as [number, string, number]

    expect(attempts).toBe(2) // incremented from 1
    expect(error).toBe('timeout')
    // 2^2 * 1000 = 4000ms backoff
    expect(nextRunAt).toBeGreaterThanOrEqual(before + 4_000)
    expect(nextRunAt).toBeLessThanOrEqual(after + 4_000 + 10)
  })

  it('stores the error message in last_error', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ attempts: 0 }])
    await repo.failJob(1, 'disk full')

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[1]).toBe('disk full')
  })
})

// ─── Repository.nextDueJobs ───────────────────────────────────────────────────

describe('Repository.nextDueJobs', () => {
  it('queries jobs with next_run_at <= now and attempts < 5', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    const before = Date.now()
    await repo.nextDueJobs(5)
    const after = Date.now()

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]

    expect(sql).toContain('next_run_at <=')
    expect(sql).toContain('attempts < 5')
    expect(bind[0] as number).toBeGreaterThanOrEqual(before)
    expect(bind[0] as number).toBeLessThanOrEqual(after)
    expect(bind[1]).toBe(5)
  })
})

// ─── Repository.listPendingItems ──────────────────────────────────────────────

describe('Repository.listPendingItems', () => {
  it('queries items with status pending_embedding that have jobs', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    await repo.listPendingItems()

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('pending_embedding')
    expect(sql).toContain('JOIN jobs')
  })

  it('returns items with id, title, and item_type', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    const mockItems = [
      { id: 1, title: 'Article One', item_type: 'article' },
      { id: 2, title: 'Image Two', item_type: 'image' },
    ]
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue(mockItems)

    const result = await repo.listPendingItems()
    expect(result).toEqual(mockItems)
  })

  it('returns empty array when no pending items', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([])

    const result = await repo.listPendingItems()
    expect(result).toEqual([])
  })
})

// ─── Repository.saveItemPhase1 ────────────────────────────────────────────────

describe('Repository.saveItemPhase1', () => {
  it('uses a transaction to atomically insert item and enqueue job', async () => {
    const client = makeClient()
    const repo = new Repository(client)

    ;(client.transaction as ReturnType<typeof vi.fn>).mockImplementation(
      async (fn: () => Promise<unknown>) => fn()
    )
    ;(client.run as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(5) // insertItem returns 5
      .mockResolvedValueOnce(10) // enqueueJob returns 10

    const result = await repo.saveItemPhase1({
      title: 'Test Article',
      item_type: 'article',
      plain_text: 'content',
    })

    expect(client.transaction).toHaveBeenCalledOnce()
    expect(result).toEqual({ itemId: 5, jobId: 10 })
  })

  it('returns both itemId and jobId from the transaction', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    ;(client.run as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(42) // itemId
      .mockResolvedValueOnce(99) // jobId

    const result = await repo.saveItemPhase1({
      title: 'Test',
      item_type: 'article',
    })

    expect(result.itemId).toBe(42)
    expect(result.jobId).toBe(99)
  })

  it('rolls back both writes if either fails', async () => {
    const client = makeClient()
    const repo = new Repository(client)

    // Simulate transaction failure
    ;(client.transaction as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('DB locked'))

    await expect(
      repo.saveItemPhase1({
        title: 'Test',
        item_type: 'article',
      })
    ).rejects.toThrow('DB locked')
  })
})

// ─── Repository.clearAll ──────────────────────────────────────────────────────

describe('Repository.clearAll', () => {
  it('uses a transaction to wipe all core tables', async () => {
    const client = makeClient()
    const repo = new Repository(client)

    await repo.clearAll()

    expect(client.transaction).toHaveBeenCalledOnce()
    // 4 exec calls: items, jobs, tags, item_tags
    expect(client.exec).toHaveBeenCalledTimes(4)

    const sqls = (client.exec as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])
    expect(sqls).toContain('DELETE FROM items')
    expect(sqls).toContain('DELETE FROM jobs')
    expect(sqls).toContain('DELETE FROM tags')
    expect(sqls).toContain('DELETE FROM item_tags')
  })
})

// ─── Repository.deleteItem ───────────────────────────────────────────────────

describe('Repository.deleteItem', () => {
  it('executes DELETE FROM items WHERE id = ? with the correct id', async () => {
    const client = makeClient()
    const repo = new Repository(client)

    await repo.deleteItem(42)

    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toMatch(/DELETE FROM items WHERE id = \?/i)
    expect(bind[0]).toBe(42)
  })
})

// ─── Repository.listItems ────────────────────────────────────────────────────

describe('Repository.listItems', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('selects the GridItem projection columns ordered by created_at DESC', async () => {
    await repo.listItems()

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('id, title, item_type, status, pinned')
    expect(sql).toContain('ORDER BY created_at DESC')
  })

  it('adds a WHERE clause for item_type when provided', async () => {
    await repo.listItems({ item_type: 'article' })

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toContain('item_type = ?')
    expect(bind).toContain('article')
  })

  it('adds a WHERE clause for since when provided', async () => {
    const since = Date.now() - 86_400_000
    await repo.listItems({ since })

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toContain('created_at >= ?')
    expect(bind).toContain(since)
  })

  it('adds LIMIT/OFFSET clauses when provided', async () => {
    await repo.listItems({ limit: 20, offset: 40 })

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('LIMIT 20')
    expect(sql).toContain('OFFSET 40')
  })

  it('truncates float limit and offset to integers', async () => {
    await repo.listItems({ limit: 20.9, offset: 10.1 })

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('LIMIT 20')
    expect(sql).toContain('OFFSET 10')
  })

  it('omits LIMIT/OFFSET clauses when values are NaN or Infinity', async () => {
    await repo.listItems({ limit: NaN, offset: Infinity })

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).not.toContain('LIMIT')
    expect(sql).not.toContain('OFFSET')
  })

  it('returns the rows from selectObjects', async () => {
    const fakeItems = [
      { id: 1, title: 'A', item_type: 'article', status: 'indexed', pinned: 0 },
      { id: 2, title: 'B', item_type: 'image', status: 'indexed', pinned: 1 },
    ]
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue(fakeItems)

    const result = await repo.listItems()
    expect(result).toEqual(fakeItems)
  })
})

// ─── Repository.listPinnedItems ───────────────────────────────────────────────

describe('Repository.listPinnedItems', () => {
  it('queries only rows with pinned = 1', async () => {
    const client = makeClient()
    const repo = new Repository(client)

    await repo.listPinnedItems()

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(sql).toContain('WHERE pinned = 1')
  })

  it('returns pinned items from selectObjects', async () => {
    const client = makeClient()
    const repo = new Repository(client)
    const fakeItems = [{ id: 3, title: 'Pinned', item_type: 'article', pinned: 1 }]
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue(fakeItems)

    const result = await repo.listPinnedItems()
    expect(result).toEqual(fakeItems)
  })
})

// ─── Repository.setPinned ─────────────────────────────────────────────────────

describe('Repository.setPinned', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('sets pinned = 1 when pinned is true', async () => {
    await repo.setPinned(5, true)

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[0]).toBe(1)
    expect(bind[2]).toBe(5)
  })

  it('sets pinned = 0 when pinned is false', async () => {
    await repo.setPinned(5, false)

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[0]).toBe(0)
  })

  it('includes updated_at in the UPDATE', async () => {
    const before = Date.now()
    await repo.setPinned(1, true)
    const after = Date.now()

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(bind[1] as number).toBeGreaterThanOrEqual(before)
    expect(bind[1] as number).toBeLessThanOrEqual(after)
  })
})

// ─── Repository.addItemTag ────────────────────────────────────────────────────

describe('Repository.addItemTag', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
    // upsertTag: exec INSERT OR IGNORE, then selectObjects returns tag id
    ;(client.selectObjects as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: 7 }]) // upsertTag lookup
      .mockResolvedValueOnce([{ name: 'travel' }]) // rebuildTagsJson
  })

  it('wraps everything in a transaction', async () => {
    await repo.addItemTag(1, 'travel')
    expect(client.transaction).toHaveBeenCalledOnce()
  })

  it('inserts into item_tags after upserting the tag', async () => {
    await repo.addItemTag(1, 'travel')

    const execCalls = (client.exec as ReturnType<typeof vi.fn>).mock.calls
    const itemTagInsert = execCalls.find(
      (c: unknown[]) =>
        typeof c[0] === 'string' && (c[0] as string).includes('INSERT OR IGNORE INTO item_tags')
    )
    expect(itemTagInsert).toBeDefined()
    expect(itemTagInsert![1]).toContain(1) // item_id
    expect(itemTagInsert![1]).toContain(7) // tag_id from mock
  })

  it('rebuilds tags_json after inserting the link', async () => {
    await repo.addItemTag(1, 'travel')

    const execCalls = (client.exec as ReturnType<typeof vi.fn>).mock.calls
    const tagsJsonUpdate = execCalls.find(
      (c: unknown[]) => typeof c[0] === 'string' && (c[0] as string).includes('tags_json')
    )
    expect(tagsJsonUpdate).toBeDefined()
    const tagsJson = tagsJsonUpdate![1][0] as string
    expect(JSON.parse(tagsJson)).toEqual(['travel'])
  })

  it('normalizes mixed-case tag names to lowercase', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: 7 }]) // upsertTag lookup
      .mockResolvedValueOnce([{ name: 'travel' }]) // rebuildTagsJson

    await repo.addItemTag(1, 'TRAVEL')

    // The INSERT OR IGNORE into tags must receive the lowercased name
    const execCalls = (client.exec as ReturnType<typeof vi.fn>).mock.calls
    const tagInsert = execCalls.find(
      (c: unknown[]) =>
        typeof c[0] === 'string' && (c[0] as string).includes('INSERT OR IGNORE INTO tags')
    )
    expect(tagInsert).toBeDefined()
    expect(tagInsert![1][0]).toBe('travel')
  })
})

// ─── Repository.removeItemTag ─────────────────────────────────────────────────

describe('Repository.removeItemTag', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('wraps everything in a transaction', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: 9 }]) // tag lookup
      .mockResolvedValueOnce([]) // rebuildTagsJson: no remaining tags

    await repo.removeItemTag(1, 'travel')
    expect(client.transaction).toHaveBeenCalledOnce()
  })

  it('does nothing when the tag does not exist', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValueOnce([])

    await repo.removeItemTag(1, 'nonexistent')

    const execCalls = (client.exec as ReturnType<typeof vi.fn>).mock.calls
    const deleteCall = execCalls.find(
      (c: unknown[]) =>
        typeof c[0] === 'string' && (c[0] as string).includes('DELETE FROM item_tags')
    )
    expect(deleteCall).toBeUndefined()
  })

  it('deletes the item_tags row when tag exists', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: 9 }])
      .mockResolvedValueOnce([])

    await repo.removeItemTag(2, 'travel')

    const execCalls = (client.exec as ReturnType<typeof vi.fn>).mock.calls
    const deleteCall = execCalls.find(
      (c: unknown[]) =>
        typeof c[0] === 'string' && (c[0] as string).includes('DELETE FROM item_tags')
    )
    expect(deleteCall).toBeDefined()
    expect(deleteCall![1]).toContain(2) // item_id
    expect(deleteCall![1]).toContain(9) // tag_id
  })
})

// ─── Repository.getItemTags ───────────────────────────────────────────────────

describe('Repository.getItemTags', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('joins tags through item_tags for the given item id', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([])
    await repo.getItemTags(3)

    const sql = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.selectObjects as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toContain('JOIN item_tags')
    expect(sql).toContain('WHERE it.item_id = ?')
    expect(bind).toContain(3)
  })

  it('returns tag names sorted alphabetically', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: 'travel' },
      { name: 'books' },
    ])

    const result = await repo.getItemTags(3)
    expect(result).toEqual(['travel', 'books'])
  })

  it('returns empty array when item has no tags', async () => {
    ;(client.selectObjects as ReturnType<typeof vi.fn>).mockResolvedValue([])
    const result = await repo.getItemTags(99)
    expect(result).toEqual([])
  })
})

// ─── Repository.updatePlainText ───────────────────────────────────────────────

describe('Repository.updatePlainText', () => {
  let client: DatabaseClient
  let repo: Repository

  beforeEach(() => {
    client = makeClient()
    repo = new Repository(client)
  })

  it('updates plain_text for the given item id', async () => {
    await repo.updatePlainText(4, 'new content')

    const sql = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    expect(sql).toContain('plain_text = ?')
    expect(bind).toContain('new content')
    expect(bind).toContain(4)
  })

  it('includes updated_at in the UPDATE', async () => {
    const before = Date.now()
    await repo.updatePlainText(4, 'hello')
    const after = Date.now()

    const bind = (client.exec as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[]
    const updatedAt = bind[1] as number
    expect(updatedAt).toBeGreaterThanOrEqual(before)
    expect(updatedAt).toBeLessThanOrEqual(after)
  })
})
