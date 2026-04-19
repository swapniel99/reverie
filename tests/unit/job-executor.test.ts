import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prepareEmbeddingText, executeJob } from '../../src/offscreen/job-executor'
import type { Item } from '../../src/offscreen/db'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('../../src/offscreen/clip', () => ({
  loadClip: vi.fn().mockResolvedValue(undefined),
  encodeText: vi.fn().mockResolvedValue(new Float32Array(512).fill(0.1)),
  encodeImage: vi.fn().mockResolvedValue(new Float32Array(512).fill(0.2)),
  getLoadedModelVersion: vi.fn().mockReturnValue('swapniel99/jina-clip-v1'),
}))

vi.mock('../../src/offscreen/vector-index', () => ({
  initVectorIndex: vi.fn().mockResolvedValue(undefined),
  addVector: vi.fn(),
  updateVector: vi.fn(),
}))

vi.mock('../../src/offscreen/text-index', () => ({
  loadTextIndex: vi.fn().mockResolvedValue(undefined),
  addDocument: vi.fn(),
  updateDocument: vi.fn(),
}))

vi.mock('../../src/offscreen/clip-labels', () => ({
  computeClipLabels: vi.fn().mockResolvedValue(['dummy-label']),
  computeDominantColor: vi.fn().mockResolvedValue('teal'),
}))

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 1,
    title: 'Test Title',
    item_type: 'article',
    status: 'pending_embedding',
    source_url: null,
    raw_html: null,
    cleaned_html: null,
    plain_text: null,
    embedding: null,
    embedding_model_version: '',
    metadata_json: null,
    tags_json: null,
    thumbnail_blob_id: null,
    created_at: Date.now(),
    updated_at: Date.now(),
    retry_count: 0,
    pinned: 0,
    ...overrides,
  }
}

// ─── prepareEmbeddingText ─────────────────────────────────────────────────────

describe('prepareEmbeddingText — article', () => {
  it('uses title + og_description when available', () => {
    const item = makeItem({
      item_type: 'article',
      source_url: 'https://www.nytimes.com/article.html',
      metadata_json: JSON.stringify({ og_description: 'OG desc' }),
    })
    expect(prepareEmbeddingText(item)).toBe(
      'An article about: Test Title (on nytimes.com)\n\nOG desc'
    )
  })

  it('falls back to title + first 2000 chars of plain_text', () => {
    const item = makeItem({
      item_type: 'article',
      source_url: 'https://wired.com/tech.html',
      plain_text: 'body text',
    })
    expect(prepareEmbeddingText(item)).toBe(
      'An article about: Test Title (on wired.com)\n\nbody text'
    )
  })

  it('falls back to title only when no text available', () => {
    const item = makeItem({ item_type: 'article', source_url: 'https://wikipedia.org/wiki/Clip' })
    expect(prepareEmbeddingText(item)).toBe('An article about: Test Title (on wikipedia.org)')
  })
})

describe('prepareEmbeddingText — highlight', () => {
  it('returns the highlighted plain_text', () => {
    const item = makeItem({ item_type: 'highlight', plain_text: 'selected text' })
    expect(prepareEmbeddingText(item)).toBe('A text highlight about: selected text')
  })

  it('falls back to title when no plain_text', () => {
    const item = makeItem({ item_type: 'highlight' })
    expect(prepareEmbeddingText(item)).toBe('A text highlight about: Test Title')
  })
})

describe('prepareEmbeddingText — video', () => {
  it('uses title + description', () => {
    const item = makeItem({
      item_type: 'video',
      metadata_json: JSON.stringify({ description: 'Video desc' }),
    })
    expect(prepareEmbeddingText(item)).toBe('A video about: Test Title\n\nVideo desc')
  })

  it('falls back to title only', () => {
    const item = makeItem({ item_type: 'video' })
    expect(prepareEmbeddingText(item)).toBe('A video about: Test Title')
  })
})

describe('prepareEmbeddingText — recipe', () => {
  it('uses title + ingredients list', () => {
    const item = makeItem({
      item_type: 'recipe',
      metadata_json: JSON.stringify({ ingredients: ['flour', 'eggs', 'sugar'] }),
    })
    expect(prepareEmbeddingText(item)).toBe(
      'A cooking recipe for Test Title. Ingredients include: flour, eggs, sugar'
    )
  })

  it('falls back to title + description when no ingredients', () => {
    const item = makeItem({
      item_type: 'recipe',
      metadata_json: JSON.stringify({ description: 'A recipe desc' }),
    })
    expect(prepareEmbeddingText(item)).toBe('A cooking recipe for Test Title. A recipe desc')
  })
})

describe('prepareEmbeddingText — image', () => {
  it('uses alt text from metadata', () => {
    const item = makeItem({
      item_type: 'image',
      metadata_json: JSON.stringify({ alt: 'Alt text' }),
    })
    expect(prepareEmbeddingText(item)).toBe('A photo of: Alt text')
  })

  it('falls back to source_page_title', () => {
    const item = makeItem({
      item_type: 'image',
      metadata_json: JSON.stringify({ source_page_title: 'Page Title' }),
    })
    expect(prepareEmbeddingText(item)).toBe('A photo of: Page Title')
  })

  it('falls back to item title', () => {
    const item = makeItem({ item_type: 'image' })
    expect(prepareEmbeddingText(item)).toBe('A photo of: Test Title')
  })
})

// ─── executeJob ───────────────────────────────────────────────────────────────

describe('executeJob', () => {
  let mockRepo: ReturnType<typeof makeMockRepo>
  let mockClient: ReturnType<typeof makeMockClient>

  function makeMockClient() {
    return {
      ready: vi.fn().mockResolvedValue(undefined),
      exec: vi.fn().mockResolvedValue(undefined),
      selectObjects: vi.fn().mockResolvedValue([]),
      run: vi.fn().mockResolvedValue(1),
      transaction: vi.fn().mockImplementation(async (fn: () => Promise<unknown>) => fn()),
    }
  }

  function makeMockRepo() {
    return {
      getItem: vi.fn(),
      updateItem: vi.fn().mockResolvedValue(undefined),
      completeJob: vi.fn().mockResolvedValue(undefined),
      enqueueJob: vi.fn().mockResolvedValue(1),
      addItemTag: vi.fn().mockResolvedValue(undefined),
    }
  }

  beforeEach(() => {
    mockClient = makeMockClient()
    mockRepo = makeMockRepo()
    vi.clearAllMocks()
  })

  it('returns indexed status with item metadata', async () => {
    const item = makeItem({ id: 42, title: 'My Article', item_type: 'article' })
    mockRepo.getItem.mockResolvedValue(item)

    const result = await executeJob(
      { id: 10, item_id: 42, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(result.status).toBe('indexed')
    expect(result.itemId).toBe(42)
    expect(result.title).toBe('My Article')
    expect(result.item_type).toBe('article')
  })

  it('calls updateItem with embedding and status=indexed', async () => {
    const item = makeItem({ id: 5, item_type: 'highlight', plain_text: 'hello' })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 1, item_id: 5, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    const updateCall = (mockRepo.updateItem as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(updateCall[0]).toBe(5)
    expect(updateCall[1]).toMatchObject({ status: 'indexed' })
    expect(updateCall[1].embedding).toBeInstanceOf(Uint8Array)
  })

  it('calls completeJob after successful embed', async () => {
    const item = makeItem({ id: 7, item_type: 'article' })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 99, item_id: 7, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(mockRepo.completeJob).toHaveBeenCalledWith(99)
  })

  it('throws if item not found', async () => {
    mockRepo.getItem.mockResolvedValue(null)

    await expect(
      executeJob(
        { id: 1, item_id: 999, kind: 'embed', attempts: 0 },
        mockRepo as never,
        mockClient as never
      )
    ).rejects.toThrow('not found')
  })

  it('uses updateVector for reindex jobs', async () => {
    const { updateVector } = await import('../../src/offscreen/vector-index')
    const { addVector } = await import('../../src/offscreen/vector-index')

    const item = makeItem({ id: 3, item_type: 'article', status: 'indexed' })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 2, item_id: 3, kind: 'reindex', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(updateVector).toHaveBeenCalledWith(3, expect.any(Float32Array))
    expect(addVector).not.toHaveBeenCalled()
  })

  it('elevates labels to tags on embed job', async () => {
    const item = makeItem({ id: 10, item_type: 'article' })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 1, item_id: 10, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    // From mock clip-labels.ts: returns ['dummy-label']
    expect(mockRepo.addItemTag).toHaveBeenCalledWith(10, 'dummy-label')
  })

  it('elevates labels and dominant_color to tags on embed job for images', async () => {
    const item = makeItem({
      id: 12,
      item_type: 'image',
      source_url: 'https://example.com/photo.jpg',
    })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 1, item_id: 12, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(mockRepo.addItemTag).toHaveBeenCalledWith(12, 'dummy-label')
    expect(mockRepo.addItemTag).toHaveBeenCalledWith(12, 'teal')
  })

  it('uses weighted fusion of image and title embeddings for image items', async () => {
    const { encodeImage, encodeText } = await import('../../src/offscreen/clip')
    const item = makeItem({
      id: 13,
      item_type: 'image',
      title: 'Sunset Photo',
      source_url: 'https://example.com/sunset.jpg',
    })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 1, item_id: 13, kind: 'embed', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(encodeImage).toHaveBeenCalledWith('https://example.com/sunset.jpg')
    expect(encodeText).toHaveBeenCalledWith('Sunset Photo')
  })

  it('does NOT elevate labels to tags on reindex job', async () => {
    const item = makeItem({ id: 11, item_type: 'article', status: 'indexed' })
    mockRepo.getItem.mockResolvedValue(item)

    await executeJob(
      { id: 2, item_id: 11, kind: 'reindex', attempts: 0 },
      mockRepo as never,
      mockClient as never
    )

    expect(mockRepo.addItemTag).not.toHaveBeenCalled()
  })
})
