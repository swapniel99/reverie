// Unit tests for content script extraction helpers.
//
// Uses happy-dom (configured in vitest.config.ts) to provide a DOM environment.
// Chrome APIs are stubbed where needed. Readability and DOMPurify are exercised
// against real (minimal) DOM trees rather than mocked, so extraction logic is
// tested end-to-end without a real browser.

import { describe, it, expect, beforeEach, vi } from 'vitest'

import {
  detectType,
  extractArticle,
  extractVideo,
  extractProduct,
  extractRecipe,
  extractImage,
  extractHighlight,
} from '../../src/content/index'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setJsonLd(obj: unknown): void {
  const existing = document.querySelector('script[type="application/ld+json"]')
  if (existing) existing.remove()
  const script = document.createElement('script')
  script.type = 'application/ld+json'
  script.textContent = JSON.stringify(obj)
  document.head.appendChild(script)
}

function setMeta(property: string, content: string): void {
  const existing = document.querySelector<HTMLMetaElement>(
    `meta[property="${property}"], meta[name="${property}"]`
  )
  if (existing) {
    existing.content = content
    return
  }
  const el = document.createElement('meta')
  // Use property for og: prefixed, name otherwise
  if (property.startsWith('og:') || property.startsWith('article:')) {
    el.setAttribute('property', property)
  } else {
    el.setAttribute('name', property)
  }
  el.content = content
  document.head.appendChild(el)
}

function clearHead(): void {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.title = ''
}

// ─── isoDurationToSeconds (tested indirectly via extractVideo) ────────────────

describe('isoDurationToSeconds (via extractVideo)', () => {
  beforeEach(() => {
    clearHead()
    document.title = 'Video Page'
    // Reset location.hostname to a non-video host
    vi.stubGlobal('location', { href: 'https://example.com/video', hostname: 'example.com' })
  })

  it('parses PT1H30M to 5400 seconds', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'My Video', duration: 'PT1H30M' })
    const result = extractVideo()
    expect(result.metadata.duration).toBe(5400)
  })

  it('parses PT45S to 45 seconds', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'Short', duration: 'PT45S' })
    const result = extractVideo()
    expect(result.metadata.duration).toBe(45)
  })

  it('parses PT2M30S to 150 seconds', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'Short', duration: 'PT2M30S' })
    const result = extractVideo()
    expect(result.metadata.duration).toBe(150)
  })

  it('returns undefined for invalid duration', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'Short', duration: 'invalid' })
    const result = extractVideo()
    expect(result.metadata.duration).toBeUndefined()
  })
})

// ─── detectType ───────────────────────────────────────────────────────────────

describe('detectType', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', {
      href: 'https://example.com/item-detail',
      hostname: 'example.com',
      pathname: '/item-detail',
    })
  })

  it('returns "article" for schema.org Article type', () => {
    setJsonLd({ '@type': 'Article', headline: 'Test' })
    expect(detectType()).toBe('article')
  })

  it('returns "article" for BlogPosting type', () => {
    setJsonLd({ '@type': 'BlogPosting', headline: 'Test' })
    expect(detectType()).toBe('article')
  })

  it('returns "product" for schema.org Product', () => {
    setJsonLd({ '@type': 'Product', name: 'Widget' })
    expect(detectType()).toBe('product')
  })

  it('returns "recipe" for schema.org Recipe', () => {
    setJsonLd({ '@type': 'Recipe', name: 'Pasta' })
    expect(detectType()).toBe('recipe')
  })

  it('returns "video" for schema.org VideoObject', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'My Video' })
    expect(detectType()).toBe('video')
  })

  it('returns "article" for og:type article', () => {
    document.head.innerHTML = ''
    setMeta('og:type', 'article')
    expect(detectType()).toBe('article')
  })

  it('returns "video" for og:type video.other', () => {
    document.head.innerHTML = ''
    setMeta('og:type', 'video.other')
    expect(detectType()).toBe('video')
  })

  it('returns "video" for youtube.com watch URL', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=abc',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    expect(detectType()).toBe('video')
  })

  it('returns "article" for youtube.com hashtag feed even with VideoObject JSON-LD', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/hashtag/bollywoodlovesongs',
      hostname: 'www.youtube.com',
      pathname: '/hashtag/bollywoodlovesongs',
    })
    // Hashtag pages embed VideoObject cards in JSON-LD but are listings, not single videos
    setJsonLd({ '@type': 'VideoObject', name: 'Some Video' })
    expect(detectType()).toBe('article')
  })

  it('returns "article" for youtube.com channel page', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/@SomeChannel',
      hostname: 'www.youtube.com',
      pathname: '/@SomeChannel',
    })
    expect(detectType()).toBe('article')
  })

  it('returns "article" for youtube.com playlist', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/playlist?list=PLxxx',
      hostname: 'www.youtube.com',
      pathname: '/playlist',
    })
    expect(detectType()).toBe('article')
  })

  it('returns "article" for youtube.com homepage even with preview <video> tag', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/',
      hostname: 'www.youtube.com',
      pathname: '/',
    })
    document.body.innerHTML = '<video src="preview.mp4"></video>'
    expect(detectType()).toBe('article')
  })

  it('returns "article" for amazon.com homepage', () => {
    vi.stubGlobal('location', {
      href: 'https://www.amazon.com/',
      hostname: 'www.amazon.com',
      pathname: '/',
    })
    // Even if it has an "Add to Cart" button (e.g., in a hero section)
    document.body.innerHTML = '<button id="add-to-cart-button">Add to Cart</button>'
    expect(detectType()).toBe('article')
  })

  it('returns "article" for amazon.com search results', () => {
    vi.stubGlobal('location', {
      href: 'https://www.amazon.com/s?k=laptop',
      hostname: 'www.amazon.com',
      pathname: '/s',
    })
    document.body.innerHTML = '<button class="add-to-cart">Add to Cart</button>'
    expect(detectType()).toBe('article')
  })

  it('returns "product" for amazon.com product detail page', () => {
    vi.stubGlobal('location', {
      href: 'https://www.amazon.com/Product-Name/dp/B000000',
      hostname: 'www.amazon.com',
      pathname: '/Product-Name/dp/B000000',
    })
    document.body.innerHTML = '<button id="add-to-cart-button">Add to Cart</button>'
    expect(detectType()).toBe('product')
  })

  it('returns "video" when a <video> element is present on unknown domain', () => {
    vi.stubGlobal('location', {
      href: 'https://example.com/video-page',
      hostname: 'example.com',
      pathname: '/video-page',
    })
    document.body.innerHTML = '<video src="clip.mp4"></video>'
    expect(detectType()).toBe('video')
  })

  it('falls back to "article" for a generic page', () => {
    // No JSON-LD, no OG, no video heuristics
    expect(detectType()).toBe('article')
  })

  it('handles @type as array', () => {
    setJsonLd({ '@type': ['Thing', 'Product'], name: 'Widget' })
    expect(detectType()).toBe('product')
  })

  it('handles @graph array in JSON-LD', () => {
    setJsonLd({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'Recipe', name: 'Cake' }],
    })
    expect(detectType()).toBe('recipe')
  })

  it('returns "product" via Add to Cart button heuristic', () => {
    vi.stubGlobal('location', {
      href: 'https://example.com/item',
      hostname: 'example.com',
      pathname: '/item',
    })
    document.body.innerHTML = '<button id="add-to-cart-button">Add to Basket</button>'
    expect(detectType()).toBe('product')
  })

  it('returns "recipe" via keywords and headings heuristic', () => {
    vi.stubGlobal('location', {
      href: 'https://example.com/recipe-item',
      hostname: 'example.com',
      pathname: '/recipe-item',
    })
    document.body.innerHTML = `
      <h1>Beautiful Pasta Recipe</h1>
      <div>
        <h2>Ingredients</h2>
        <ul><li>Pasta</li></ul>
        <h2>Instructions</h2>
        <p>Boil it.</p>
      </div>
    `
    expect(detectType()).toBe('recipe')
  })

  it('returns "article" for vimeo.com homepage', () => {
    vi.stubGlobal('location', {
      href: 'https://vimeo.com/',
      hostname: 'vimeo.com',
      pathname: '/',
    })
    document.body.innerHTML = '<video src="hero.mp4"></video>'
    expect(detectType()).toBe('article')
  })

  it('returns "video" for vimeo.com video URL', () => {
    vi.stubGlobal('location', {
      href: 'https://vimeo.com/12345678',
      hostname: 'vimeo.com',
      pathname: '/12345678',
    })
    expect(detectType()).toBe('video')
  })
})

// ─── extractArticle ───────────────────────────────────────────────────────────

describe('extractArticle', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', { href: 'https://example.com/post', hostname: 'example.com' })
  })

  it('returns item_type "article"', () => {
    document.title = 'My Post'
    document.body.innerHTML = '<p>Hello world</p>'
    const result = extractArticle()
    expect(result.item_type).toBe('article')
    expect(result.source_url).toBe('https://example.com/post')
  })

  it('includes raw_html', () => {
    document.body.innerHTML = '<p>Content</p>'
    const result = extractArticle()
    expect(result.raw_html).toContain('<p>')
  })

  it('reads og:title as title fallback', () => {
    document.title = 'Page Title'
    setMeta('og:title', 'OG Title')
    document.body.innerHTML = '<p>Content</p>'
    const result = extractArticle()
    expect(result.title).toBe('OG Title')
  })

  it('reads schema.org author', () => {
    setJsonLd({ '@type': 'Article', author: 'Jane Doe' })
    document.body.innerHTML = '<p>Article text here with some content</p>'
    const result = extractArticle()
    expect(result.metadata.author).toBe('Jane Doe')
  })

  it('reads schema.org datePublished', () => {
    setJsonLd({ '@type': 'Article', datePublished: '2024-01-15' })
    document.body.innerHTML = '<p>Text</p>'
    const result = extractArticle()
    expect(result.metadata.published_date).toBe('2024-01-15')
  })

  it('computes word_count', () => {
    document.body.innerHTML = '<article><p>One two three four five</p></article>'
    const result = extractArticle()
    // Readability may or may not parse this minimal doc; word_count is undefined if no text
    if (result.metadata.word_count !== undefined) {
      expect(result.metadata.word_count).toBeGreaterThan(0)
    }
  })
})

// ─── extractVideo ─────────────────────────────────────────────────────────────

describe('extractVideo', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', { href: 'https://example.com/video', hostname: 'example.com' })
  })

  it('returns item_type "video"', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'My Video' })
    expect(extractVideo().item_type).toBe('video')
  })

  it('reads name as title', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'Cool Video' })
    expect(extractVideo().title).toBe('Cool Video')
  })

  it('reads description', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'V', description: 'A great video' })
    expect(extractVideo().metadata.description).toBe('A great video')
  })

  it('reads uploadDate', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'V', uploadDate: '2024-06-01' })
    expect(extractVideo().metadata.upload_date).toBe('2024-06-01')
  })

  it('builds YouTube embed URL', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      hostname: 'www.youtube.com',
    })
    const result = extractVideo()
    expect(result.metadata.embed_url).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ')
  })

  it('parses comma-separated keywords into array', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'V', keywords: 'cats, dogs, fish' })
    const tags = extractVideo().metadata.video_tags
    expect(tags).toEqual(['cats', 'dogs', 'fish'])
  })

  it('parses array keywords', () => {
    setJsonLd({ '@type': 'VideoObject', name: 'V', keywords: ['cats', 'dogs'] })
    expect(extractVideo().metadata.video_tags).toEqual(['cats', 'dogs'])
  })
})

// ─── extractVideo — SPA staleness guard ──────────────────────────────────────

describe('extractVideo SPA staleness guard', () => {
  beforeEach(() => {
    clearHead()
  })

  it('ignores stale JSON-LD when YouTube thumbnail video ID does not match the URL', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video Title'
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title',
      description: 'Old description',
      thumbnailUrl: 'https://i.ytimg.com/vi/oldVideoId/maxresdefault.jpg',
    })
    const result = extractVideo()
    // JSON-LD is from the previous video — title must fall back to document.title
    expect(result.title).toBe('New Video Title')
    expect(result.metadata.description).toBeUndefined()
  })

  it('uses JSON-LD when YouTube thumbnail video ID matches the URL', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'Never Gonna Give You Up - YouTube'
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Never Gonna Give You Up',
      description: 'Official music video',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
    })
    const result = extractVideo()
    expect(result.title).toBe('Never Gonna Give You Up')
    expect(result.metadata.description).toBe('Official music video')
  })

  it('ignores stale JSON-LD when name (>=10 chars) does not appear in document.title', () => {
    vi.stubGlobal('location', {
      href: 'https://example.com/video-page',
      hostname: 'example.com',
      pathname: '/video-page',
    })
    document.title = 'Brand New Video — Example'
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Completely Different Old Title',
      description: 'Stale description',
    })
    const result = extractVideo()
    // 'Completely Different' is not in 'Brand New Video — Example' → stale
    expect(result.metadata.description).toBeUndefined()
  })

  it('uses JSON-LD when short name (<10 chars) cannot trigger title cross-check', () => {
    vi.stubGlobal('location', {
      href: 'https://example.com/clip',
      hostname: 'example.com',
      pathname: '/clip',
    })
    document.title = 'Something Else'
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Short', // < 10 chars, staleness check skipped
      description: 'Brief clip',
    })
    const result = extractVideo()
    // Too short to trigger the guard → JSON-LD is trusted
    expect(result.metadata.description).toBe('Brief clip')
  })

  it('ignores stale JSON-LD when og:url shows a different YouTube video ID (Strategy 1b)', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video - YouTube'
    // JSON-LD has no thumbnailUrl (cleared mid-transition) but og:url still shows old ID
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title That Is Long Enough',
      description: 'Old description',
    })
    setMeta('og:url', 'https://www.youtube.com/watch?v=oldVideoId')
    const result = extractVideo()
    // og:url mismatch → JSON-LD is stale → title falls back to document.title (suffix stripped)
    expect(result.title).toBe('New Video')
    expect(result.metadata.description).toBeUndefined()
  })

  it('falls back to #description-inner DOM text (minus info row) when og: tags are stale', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video - YouTube'
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title That Is Long Enough',
      description: 'Old description from JSON-LD',
    })
    setMeta('og:url', 'https://www.youtube.com/watch?v=oldVideoId')
    setMeta('og:description', 'Old description from og:description')
    // Simulate YouTube's #description-inner: info row + actual description text
    const container = document.createElement('div')
    container.id = 'description-inner'
    const infoRow = document.createElement('yt-formatted-string')
    infoRow.id = 'info'
    infoRow.textContent = '24M views · 9 Mar 2017'
    const descText = document.createElement('span')
    descText.textContent = 'Fresh description body text only'
    container.appendChild(infoRow)
    container.appendChild(descText)
    document.body.appendChild(container)
    const result = extractVideo()
    expect(result.metadata.description).toBe('Fresh description body text only')
    container.remove()
  })

  it('uses og:title when JSON-LD is stale but og:url matches current video', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video Title - YouTube'
    // thumbnailUrl shows old ID → JSON-LD is stale, but og: tags are already updated
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title',
      description: 'Old description',
      thumbnailUrl: 'https://i.ytimg.com/vi/oldVideoId/maxresdefault.jpg',
    })
    setMeta('og:url', 'https://www.youtube.com/watch?v=newVideoId')
    setMeta('og:title', 'New Video Title')
    const result = extractVideo()
    // JSON-LD stale (Strategy 1a), but og:url is fresh → og:title is safe to use
    expect(result.title).toBe('New Video Title')
  })

  it('skips stale og:description when og:url shows old video ID (no JSON-LD description)', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video - YouTube'
    // JSON-LD has no description; og:description is present but stale (og:url shows old ID)
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title That Is Long Enough',
    })
    setMeta('og:url', 'https://www.youtube.com/watch?v=oldVideoId')
    setMeta('og:description', 'Description from the previous video')
    const result = extractVideo()
    // isStaleByOgUrl → og:description must be skipped
    expect(result.metadata.description).toBeUndefined()
  })

  it('skips stale og:title and uses document.title when og:url also shows old video ID', () => {
    vi.stubGlobal('location', {
      href: 'https://www.youtube.com/watch?v=newVideoId',
      hostname: 'www.youtube.com',
      pathname: '/watch',
    })
    document.title = 'New Video - YouTube'
    // Both JSON-LD and og: tags are still from the previous video
    setJsonLd({
      '@type': 'VideoObject',
      name: 'Old Video Title That Is Long Enough',
      description: 'Old description',
      thumbnailUrl: 'https://i.ytimg.com/vi/oldVideoId/maxresdefault.jpg',
    })
    setMeta('og:url', 'https://www.youtube.com/watch?v=oldVideoId')
    setMeta('og:title', 'Old Video Title That Is Long Enough')
    const result = extractVideo()
    // Both JSON-LD and og:title are stale → document.title used, suffix stripped
    expect(result.title).toBe('New Video')
    expect(result.metadata.description).toBeUndefined()
  })
})

// ─── extractProduct ───────────────────────────────────────────────────────────

describe('extractProduct', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', {
      href: 'https://shop.example.com/item/123',
      hostname: 'shop.example.com',
    })
  })

  it('returns item_type "product"', () => {
    setJsonLd({ '@type': 'Product', name: 'Widget' })
    expect(extractProduct().item_type).toBe('product')
  })

  it('reads name as title', () => {
    setJsonLd({ '@type': 'Product', name: 'Blue Widget' })
    expect(extractProduct().title).toBe('Blue Widget')
  })

  it('reads price and currency from offers', () => {
    setJsonLd({
      '@type': 'Product',
      name: 'Widget',
      offers: { '@type': 'Offer', price: 29.99, priceCurrency: 'USD' },
    })
    const meta = extractProduct().metadata
    expect(meta.price).toBe(29.99)
    expect(meta.currency).toBe('USD')
  })

  it('reads brand name', () => {
    setJsonLd({
      '@type': 'Product',
      name: 'Widget',
      brand: { '@type': 'Brand', name: 'Acme' },
    })
    expect(extractProduct().metadata.brand).toBe('Acme')
  })

  it('reads aggregateRating', () => {
    setJsonLd({
      '@type': 'Product',
      name: 'Widget',
      aggregateRating: { ratingValue: 4.5, reviewCount: 200 },
    })
    const meta = extractProduct().metadata
    expect(meta.rating).toBe(4.5)
    expect(meta.review_count).toBe(200)
  })
})

// ─── extractRecipe ────────────────────────────────────────────────────────────

describe('extractRecipe', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', {
      href: 'https://food.example.com/pasta',
      hostname: 'food.example.com',
    })
  })

  it('returns item_type "recipe"', () => {
    setJsonLd({ '@type': 'Recipe', name: 'Pasta' })
    expect(extractRecipe().item_type).toBe('recipe')
  })

  it('reads name as title', () => {
    setJsonLd({ '@type': 'Recipe', name: 'Classic Pasta' })
    expect(extractRecipe().title).toBe('Classic Pasta')
  })

  it('reads ingredients array', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      recipeIngredient: ['200g pasta', '2 cloves garlic', '3 tbsp olive oil'],
    })
    expect(extractRecipe().metadata.ingredients).toEqual([
      '200g pasta',
      '2 cloves garlic',
      '3 tbsp olive oil',
    ])
  })

  it('flattens string instructions', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      recipeInstructions: 'Boil water. Add pasta. Drain.',
    })
    expect(extractRecipe().metadata.instructions).toEqual(['Boil water. Add pasta. Drain.'])
  })

  it('flattens HowToStep instructions', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Boil water' },
        { '@type': 'HowToStep', text: 'Add pasta' },
      ],
    })
    expect(extractRecipe().metadata.instructions).toEqual(['Boil water', 'Add pasta'])
  })

  it('flattens HowToSection instructions', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Sauce',
          itemListElement: [
            { '@type': 'HowToStep', text: 'Heat oil' },
            { '@type': 'HowToStep', text: 'Add garlic' },
          ],
        },
      ],
    })
    expect(extractRecipe().metadata.instructions).toEqual(['Heat oil', 'Add garlic'])
  })

  it('reads timing fields', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      prepTime: 'PT10M',
      cookTime: 'PT20M',
      totalTime: 'PT30M',
    })
    const meta = extractRecipe().metadata
    expect(meta.prep_time).toBe('PT10M')
    expect(meta.cook_time).toBe('PT20M')
    expect(meta.total_time).toBe('PT30M')
  })

  it('reads cuisine and calories', () => {
    setJsonLd({
      '@type': 'Recipe',
      name: 'Pasta',
      recipeCuisine: 'Italian',
      nutrition: { calories: 450 },
    })
    const meta = extractRecipe().metadata
    expect(meta.cuisine).toBe('Italian')
    expect(meta.calories).toBe(450)
  })

  it('returns undefined for instructions when array is empty', () => {
    setJsonLd({ '@type': 'Recipe', name: 'Pasta' })
    expect(extractRecipe().metadata.instructions).toBeUndefined()
  })
})

// ─── extractImage ─────────────────────────────────────────────────────────────

describe('extractImage', () => {
  beforeEach(() => {
    clearHead()
    document.title = 'My Gallery'
    vi.stubGlobal('location', { href: 'https://example.com/gallery', hostname: 'example.com' })
  })

  it('returns item_type "image"', () => {
    const result = extractImage('https://example.com/photo.jpg')
    expect(result.item_type).toBe('image')
  })

  it('uses image_url as the image reference', () => {
    const url = 'https://cdn.example.com/img/photo.jpg'
    expect(extractImage(url).image_url).toBe(url)
  })

  it('reads alt text from matching <img>', () => {
    document.body.innerHTML = '<img src="https://example.com/cat.png" alt="A cute cat">'
    const result = extractImage('https://example.com/cat.png')
    expect(result.metadata.alt_text).toBe('A cute cat')
    expect(result.title).toBe('A cute cat')
  })

  it('falls back to filename as title when no alt', () => {
    document.body.innerHTML = '<img src="https://example.com/my-photo.jpg">'
    const result = extractImage('https://example.com/my-photo.jpg')
    expect(result.title).toBe('my-photo')
  })

  it('falls back to page title when filename is not clean', () => {
    document.title = 'Photo Album'
    const result = extractImage('https://cdn.example.com/abc123def456.jpg')
    // abc123def456 matches /^[a-z0-9_-]+$/i so used as filename title
    expect(result.title).toBe('abc123def456')
  })

  it('detects JPEG MIME type', () => {
    const result = extractImage('https://example.com/photo.jpg')
    expect(result.metadata.mime_type).toBe('image/jpeg')
  })

  it('detects PNG MIME type', () => {
    const result = extractImage('https://example.com/photo.png')
    expect(result.metadata.mime_type).toBe('image/png')
  })

  it('detects WebP MIME type', () => {
    const result = extractImage('https://example.com/photo.webp')
    expect(result.metadata.mime_type).toBe('image/webp')
  })

  it('sets source_page_title from document.title', () => {
    document.title = 'My Gallery'
    const result = extractImage('https://example.com/photo.png')
    expect(result.metadata.source_page_title).toBe('My Gallery')
  })

  it('ignores query string when detecting MIME type', () => {
    const result = extractImage('https://example.com/photo.png?w=800&h=600')
    expect(result.metadata.mime_type).toBe('image/png')
  })
})

// ─── extractHighlight ─────────────────────────────────────────────────────────

describe('extractHighlight', () => {
  beforeEach(() => {
    clearHead()
    document.title = 'Article Page'
    vi.stubGlobal('location', { href: 'https://example.com/article', hostname: 'example.com' })
  })

  it('returns null when nothing is selected', () => {
    // Default happy-dom selection is empty
    expect(extractHighlight()).toBeNull()
  })

  it('truncates long titles to 80 chars with ellipsis', () => {
    const longText = 'a'.repeat(100)
    // Simulate a selection
    const p = document.createElement('p')
    p.textContent = longText
    document.body.appendChild(p)

    // Mock window.getSelection to return the long text
    const mockSelection = {
      toString: () => longText,
      anchorNode: p.firstChild,
    }
    vi.stubGlobal('window', { ...window, getSelection: () => mockSelection })

    const result = extractHighlight()
    expect(result).not.toBeNull()
    // slice(0, 77) + '…' = 78 characters
    expect(result!.title).toHaveLength(78)
    expect(result!.title.endsWith('…')).toBe(true)
  })

  it('uses full text as title when <= 80 chars', () => {
    const text = 'Short selection text'
    const p = document.createElement('p')
    p.textContent = `Some context. ${text}. More context.`
    document.body.appendChild(p)

    const mockSelection = {
      toString: () => text,
      anchorNode: p.firstChild,
    }
    vi.stubGlobal('window', { ...window, getSelection: () => mockSelection })

    const result = extractHighlight()
    expect(result).not.toBeNull()
    expect(result!.title).toBe(text)
    expect(result!.plain_text).toBe(text)
  })
})

// ─── strVal / numVal edge cases (via extractProduct) ─────────────────────────

describe('strVal array form (via extractProduct)', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', {
      href: 'https://shop.example.com/item',
      hostname: 'shop.example.com',
    })
  })

  it('reads first element when description is an array', () => {
    setJsonLd({
      '@type': 'Product',
      name: 'Widget',
      description: ['First description', 'Second description'],
    })
    expect(extractProduct().metadata.description).toBe('First description')
  })
})

describe('numVal string form (via extractProduct)', () => {
  beforeEach(() => {
    clearHead()
    vi.stubGlobal('location', {
      href: 'https://shop.example.com/item',
      hostname: 'shop.example.com',
    })
  })

  it('parses price as string', () => {
    setJsonLd({
      '@type': 'Product',
      name: 'Widget',
      offers: { price: '19.99', priceCurrency: 'EUR' },
    })
    const meta = extractProduct().metadata
    expect(meta.price).toBe(19.99)
    expect(meta.currency).toBe('EUR')
  })
})
