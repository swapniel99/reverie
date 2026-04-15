// Content script: DOM scraping, Readability extraction, schema.org/OpenGraph parsing,
// type detection, and selection capture.
//
// Declared in the manifest and injected on every page. Stays idle (just a message
// listener) until the service worker triggers an extraction request.
// Never writes to storage — returns one payload to the SW and finishes.

import { Readability } from '@mozilla/readability'
import DOMPurify from 'dompurify'
import type { ItemType } from '../offscreen/db'
import type {
  ArticleMetadata,
  VideoMetadata,
  ProductMetadata,
  RecipeMetadata,
  ImageMetadata,
  HighlightMetadata,
} from '../shared/metadata'

// ─── Types ────────────────────────────────────────────────────────────────────

export type ExtractionResult =
  | ArticleResult
  | ImageResult
  | VideoResult
  | ProductResult
  | RecipeResult
  | HighlightResult

type BaseResult = {
  item_type: ItemType
  title: string
  source_url: string
}

export type ArticleResult = BaseResult & {
  item_type: 'article'
  raw_html: string
  cleaned_html: string
  plain_text: string
  metadata: ArticleMetadata
}

export type VideoResult = BaseResult & {
  item_type: 'video'
  plain_text: string
  metadata: VideoMetadata
}

export type ProductResult = BaseResult & {
  item_type: 'product'
  plain_text: string
  metadata: ProductMetadata
}

export type RecipeResult = BaseResult & {
  item_type: 'recipe'
  plain_text: string
  metadata: RecipeMetadata
}

export type ImageResult = BaseResult & {
  item_type: 'image'
  /** Resolved absolute URL of the image */
  image_url: string
  metadata: ImageMetadata
}

export type HighlightResult = BaseResult & {
  item_type: 'highlight'
  plain_text: string
  metadata: HighlightMetadata
}

// ─── Request/response types ───────────────────────────────────────────────────

export type ExtractPageRequest = { kind: 'extract.page' }
export type ExtractHighlightRequest = { kind: 'extract.highlight' }
export type ExtractImageRequest = { kind: 'extract.image'; imageUrl: string }

export type ContentRequest = ExtractPageRequest | ExtractHighlightRequest | ExtractImageRequest

// ─── OpenGraph / schema.org helpers ──────────────────────────────────────────

function getMeta(name: string): string | undefined {
  const el =
    document.querySelector<HTMLMetaElement>(`meta[property="${name}"]`) ??
    document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  return el?.content?.trim() || undefined
}

function getJsonLd(): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = []
  document
    .querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]')
    .forEach((el) => {
      try {
        const parsed: unknown = JSON.parse(el.textContent ?? '')
        if (Array.isArray(parsed)) {
          parsed.forEach((item) => {
            if (item && typeof item === 'object') results.push(item as Record<string, unknown>)
          })
        } else if (parsed && typeof parsed === 'object') {
          results.push(parsed as Record<string, unknown>)
          // Also look inside @graph arrays
          const graph = (parsed as Record<string, unknown>)['@graph']
          if (Array.isArray(graph)) {
            graph.forEach((item) => {
              if (item && typeof item === 'object') results.push(item as Record<string, unknown>)
            })
          }
        }
      } catch {
        // Malformed JSON-LD — skip
      }
    })
  return results
}

function findJsonLdByType(type: string): Record<string, unknown> | undefined {
  return getJsonLd().find((obj) => {
    const t = obj['@type']
    return t === type || (Array.isArray(t) && t.includes(type))
  })
}

function strVal(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key]
  if (typeof v === 'string') return v.trim() || undefined
  if (Array.isArray(v) && typeof v[0] === 'string') return (v[0] as string).trim() || undefined
  return undefined
}

function numVal(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key]
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const n = parseFloat(v)
    return isNaN(n) ? undefined : n
  }
  return undefined
}

/** Parse ISO 8601 duration (e.g. "PT1H30M") to seconds. */
function isoDurationToSeconds(iso: string): number | undefined {
  const m = iso.match(/^PT?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/)
  if (!m) return undefined
  return parseInt(m[1] ?? '0') * 3600 + parseInt(m[2] ?? '0') * 60 + parseFloat(m[3] ?? '0')
}

// ─── Type detection ───────────────────────────────────────────────────────────

/**
 * Detects if the current page is likely a homepage, search result, or listing/catalog
 * rather than a specific item detail page.
 */
function isListingPage(): boolean {
  const p = window.location.pathname || '/'
  const h = window.location.href || ''
  const domain = window.location.hostname || ''

  // Any root-level homepage should be treated as a listing
  if (p === '/' || p === '/index.html' || p === '/home') return true

  // Search and Category patterns are listings regardless of domain.
  // Match at segment boundaries only — /search must not match /research,
  // /products must not match /product-details.
  const listingPatterns = [
    '/search',
    '/category',
    '/categories',
    '/collections',
    '/browse',
    '/shop',
    '/listing',
    '/tags',
    '/recipes',
    '/products',
    '/index',
  ]
  const lp = p.toLowerCase()
  if (
    listingPatterns.some(
      (pattern) => lp === pattern || lp.startsWith(pattern + '/') || lp.startsWith(pattern + '?')
    )
  )
    return true

  // Common listing query params
  const lowHref = h.toLowerCase()
  if (lowHref.includes('search_query=') || lowHref.includes('query=') || lowHref.includes('&q='))
    return true
  if (lowHref.includes('filter=') || lowHref.includes('sort=')) return true

  // Amazon specific (searching or browsing)
  if (domain.includes('amazon.') && (lowHref.includes('/s?') || lowHref.includes('/b?')))
    return true

  // YouTube listing pages (hashtag feeds, channel pages, playlists, search)
  if (
    domain.includes('youtube.com') &&
    (lp.startsWith('/hashtag/') ||
      lp.startsWith('/channel/') ||
      lp.startsWith('/@') ||
      lp.startsWith('/c/') ||
      lp.startsWith('/playlist') ||
      lp.startsWith('/results') ||
      lp === '/feed' ||
      lp.startsWith('/feed/'))
  )
    return true

  return false
}

/**
 * Determines the item type using a layered priority strategy:
 *   1. Explicit Metadata (JSON-LD, OpenGraph, Twitter Cards)
 *   2. Domain-specific heuristics (e-commerce, video hosts)
 *   3. Substrate heuristics (presence of <video> tags, Readability score)
 *
 * It uses a Listing Guard to avoid misclassifying homepages/search pages as items.
 */
export function detectType(): ItemType {
  const isListing = isListingPage()
  const domain = location.hostname
  const ogType = getMeta('og:type')
  const twitterCard = getMeta('twitter:card')

  const jsonLd = getJsonLd()
  const allJsonLdTypes = jsonLd.flatMap((obj) => {
    const t = obj['@type']
    return Array.isArray(t) ? (t as string[]) : [t as string]
  })

  // URL-path heuristics for video hosts
  const isVideoPath =
    (domain.includes('youtube.com') &&
      (location.pathname === '/watch' || location.pathname.startsWith('/shorts/'))) ||
    (domain.includes('youtu.be') && location.pathname.length > 1) ||
    (domain.includes('vimeo.com') && /^\/\d+/.test(location.pathname)) ||
    (domain.includes('twitch.tv') &&
      (location.pathname.includes('/videos/') || location.pathname.includes('/v/')))

  // 1. RECIPE (High specificity)
  if (!isListing) {
    const recipeDomains = [
      'seriouseats.com',
      'allrecipes.com',
      'foodnetwork.com',
      'delish.com',
      'epicurious.com',
      'food52.com',
    ]
    if (
      allJsonLdTypes.includes('Recipe') ||
      ogType === 'recipe' ||
      recipeDomains.some((d) => domain.includes(d)) ||
      document.querySelector('[itemprop="recipeIngredient"]') ||
      (document.querySelector('h1, h2')?.textContent?.toLowerCase().includes('recipe') &&
        document.body.innerText.includes('Ingredients') &&
        (document.body.innerText.includes('Instructions') ||
          document.body.innerText.includes('Directions')))
    ) {
      return 'recipe'
    }
  }

  // 2. PRODUCT (High specificity)
  if (!isListing) {
    const productDomains = [
      'amazon.',
      'ebay.',
      'flipkart.',
      'target.com',
      'walmart.com',
      'bestbuy.com',
      'etsy.com',
      'apple.com',
      'homedepot.com',
      'ikea.com',
      'nike.com',
    ]
    if (
      allJsonLdTypes.includes('Product') ||
      ogType === 'product' ||
      twitterCard === 'product' ||
      getMeta('product:price:amount') ||
      productDomains.some((h) => domain.includes(h)) ||
      document.querySelector(
        'button[id*="add-to-cart" i], button[class*="add-to-cart" i], button[id*="buy-button" i]'
      )
    ) {
      return 'product'
    }
  }

  // 3. VIDEO (Specific paths or VideoObject JSON-LD — never on listing pages)
  if (
    !isListing &&
    (allJsonLdTypes.includes('VideoObject') ||
      (ogType && (ogType === 'video' || ogType.startsWith('video.'))) ||
      isVideoPath)
  ) {
    return 'video'
  }

  // 4. ARTICLE (Default for non-specialized pages)
  const articleTypes = ['Article', 'BlogPosting', 'NewsArticle']
  if (
    allJsonLdTypes.some((t) => typeof t === 'string' && articleTypes.includes(t)) ||
    (ogType && ['article', 'blog', 'news.story'].includes(ogType)) ||
    ['medium.com', 'substack.com', 'nytimes.com', 'theguardian.com', 'wsj.com'].some((d) =>
      domain.includes(d)
    )
  ) {
    return 'article'
  }

  // 5. HEURISTICS (Fallbacks)
  // Check for video tags, but only on non-listing pages to avoid background previews.
  if (!isListing && document.querySelector('video, [itemtype*="VideoObject"]')) {
    return 'video'
  }

  // Readability score heuristic (only if not already classified)
  try {
    const cloned = document.cloneNode(true) as Document
    const reader = new Readability(cloned)
    const article = reader.parse()
    if (article && (article.textContent?.length ?? 0) > 500) {
      return 'article'
    }
  } catch {
    // Readability failed
  }

  return 'article' // Safe default
}

// ─── Extraction helpers ───────────────────────────────────────────────────────

function buildCommonMeta() {
  return {
    og_title: getMeta('og:title'),
    og_description: getMeta('og:description') ?? getMeta('description'),
    og_image: getMeta('og:image'),
    og_site_name: getMeta('og:site_name'),
  }
}

/** Derive best title: explicit argument (from context menu) → og:title → document.title */
function resolveTitle(candidate?: string): string {
  return candidate?.trim() || getMeta('og:title')?.trim() || document.title.trim() || location.href
}

export function extractArticle(): ArticleResult {
  const raw_html = document.documentElement.outerHTML

  // Readability on a clone so we don't mutate the live DOM
  const cloned = document.cloneNode(true) as Document
  const reader = new Readability(cloned)
  const parsed = reader.parse()

  const cleaned_html = DOMPurify.sanitize(parsed?.content ?? '', {
    USE_PROFILES: { html: true },
  })
  const plain_text = parsed?.textContent?.trim() ?? ''

  const jsonLd =
    findJsonLdByType('Article') ??
    findJsonLdByType('BlogPosting') ??
    findJsonLdByType('NewsArticle') ??
    {}

  const metadata: ArticleMetadata = {
    ...buildCommonMeta(),
    schema_type: strVal(jsonLd, '@type'),
    author: strVal(jsonLd, 'author') ?? parsed?.byline ?? undefined,
    published_date: strVal(jsonLd, 'datePublished') ?? getMeta('article:published_time'),
    description:
      strVal(jsonLd, 'description') ?? getMeta('og:description') ?? getMeta('description'),
    word_count: plain_text ? plain_text.split(/\s+/).filter(Boolean).length : undefined,
  }

  return {
    item_type: 'article',
    title: resolveTitle(parsed?.title ?? undefined),
    source_url: location.href,
    raw_html,
    cleaned_html,
    plain_text,
    metadata,
  }
}

export function extractVideo(): VideoResult {
  const rawJsonLd = findJsonLdByType('VideoObject') ?? {}

  // YouTube video ID from the current URL — updates immediately on SPA navigation,
  // making it the ground truth for detecting stale DOM metadata.
  // Matches both youtube.com/watch?v= and youtu.be/ short URLs.
  const ytCurrentId = location.href.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)/)?.[1]

  // og:url video ID — YouTube updates og: meta tags and JSON-LD together (after
  // document.title). If og:url shows a different video ID than the URL, all og: tags
  // and JSON-LD are still from the previous video.
  const ogUrlId = ytCurrentId ? (getMeta('og:url') ?? '').match(/[?&]v=([\w-]+)/)?.[1] : undefined
  const isStaleByOgUrl = !!(ytCurrentId && ogUrlId && ogUrlId !== ytCurrentId)

  // SPA staleness guard: on pages like YouTube that use history.pushState navigation,
  // location.href updates immediately but the JSON-LD VideoObject in the DOM may still
  // reflect the previous video. Detect staleness via two cross-checks:
  //
  // 1a. YouTube: thumbnailUrl contains the video ID (e.g. /vi/VIDEO_ID/). Compare with
  //     the video ID in location.href — if they differ, the JSON-LD is from the old video.
  // 1b. YouTube: og:url contains the video ID. If it differs from location.href, both
  //     og: tags and JSON-LD lag behind (covers cases where thumbnailUrl is absent).
  // 2.  General: if the JSON-LD name doesn't appear in document.title (which YouTube and
  //     most SPAs update quickly), treat the JSON-LD as stale.
  const isStaleJsonLd = (() => {
    const jsonLdName = strVal(rawJsonLd, 'name')
    if (!jsonLdName) return false // no JSON-LD at all, nothing to guard against

    if (ytCurrentId) {
      // Strategy 1a: thumbnailUrl video-ID cross-check
      const thumbnailUrl = strVal(rawJsonLd, 'thumbnailUrl')
      const ytJsonLdId = thumbnailUrl?.match(/\/vi\/([\w-]+)\//)?.[1]
      if (ytJsonLdId && ytJsonLdId !== ytCurrentId) return true

      // Strategy 1b: og:url video-ID cross-check (covers missing/cleared thumbnailUrl)
      if (isStaleByOgUrl) return true
    }

    // Strategy 2: document.title cross-check (updates within ~100ms on SPA navigation)
    const docTitle = document.title
    if (docTitle && jsonLdName.length >= 10) {
      return !docTitle.includes(jsonLdName.slice(0, 20))
    }

    return false
  })()
  const jsonLd = isStaleJsonLd ? {} : rawJsonLd

  const embed_url = ytCurrentId ? `https://www.youtube.com/embed/${ytCurrentId}` : undefined

  const durationRaw = strVal(jsonLd, 'duration')
  const duration = durationRaw ? isoDurationToSeconds(durationRaw) : undefined

  const keywordsRaw = jsonLd['keywords']
  const video_tags: string[] | undefined = Array.isArray(keywordsRaw)
    ? (keywordsRaw as unknown[]).filter((k): k is string => typeof k === 'string')
    : typeof keywordsRaw === 'string'
      ? keywordsRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined

  // Guard og:description with the same staleness check as og:title — YouTube updates
  // og:description and JSON-LD together, so if og:url shows the previous video ID,
  // og:description is also stale and must be skipped.
  // When og: tags are stale, fall back to the rendered description text in the DOM.
  // We clone #description-inner, remove the view-count/date info element that leads it,
  // then take the remaining text content which is the actual description body.
  const description = (() => {
    const fromJsonLd = strVal(jsonLd, 'description')
    if (fromJsonLd) return fromJsonLd
    // On YouTube, always prefer the rendered DOM description over og:description.
    // og:description is auto-generated by YouTube and includes view counts, hashtags,
    // and channel noise. The DOM #description-inner contains the creator's actual text.
    const ytDescContainer = ytCurrentId ? document.querySelector('#description-inner') : null
    if (ytDescContainer) {
      const clone = ytDescContainer.cloneNode(true) as Element
      // Remove the views/date info row that YouTube renders at the top
      clone.querySelector('#info, yt-formatted-string#info')?.remove()
      // Strip UI labels that appear at the bottom
      const text = clone.textContent
        ?.replace(/\s*(Show more|Show less|Transcript|More)\s*$/gi, '')
        .trim()
      if (text) return text
    }
    if (!isStaleByOgUrl) return getMeta('og:description') ?? getMeta('description')
    return undefined
  })()

  // When JSON-LD is stale, fall back to DOM elements for channel and upload date.
  const channel_name = (() => {
    const fromJsonLd = strVal(jsonLd, 'author') ?? strVal(jsonLd, 'creator')
    if (fromJsonLd) return fromJsonLd
    // DOM channel name is always current on YouTube (not subject to og: staleness)
    if (ytCurrentId) {
      return (
        document
          .querySelector(
            'ytd-video-owner-renderer #channel-name a, ytd-channel-name yt-formatted-string a'
          )
          ?.textContent?.trim() || undefined
      )
    }
    return undefined
  })()

  const upload_date = (() => {
    const fromJsonLd = strVal(jsonLd, 'uploadDate')
    if (fromJsonLd) return fromJsonLd
    if (!isStaleByOgUrl) return undefined
    // YouTube renders the date in #info-strings or inside the #info row of #description-inner.
    // Extract the date portion — it appears after the bullet separator or as a standalone string.
    const infoText = document.querySelector('#info-strings, #date yt-formatted-string')?.textContent
    if (infoText) {
      // Try to parse a date from the info text (e.g. "16 Apr 2026" or "Premiered on 14 Apr 2026")
      const cleaned = infoText.replace(/premiered on\s*/i, '').trim()
      const parsed = new Date(cleaned)
      if (!isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0]
    }
    return undefined
  })()

  const metadata: VideoMetadata = {
    ...buildCommonMeta(),
    schema_type: strVal(jsonLd, '@type') ?? 'VideoObject',
    channel_name,
    description,
    duration,
    upload_date,
    embed_url,
    video_tags,
  }

  // Build title from the safest available source.
  // og:title lags behind document.title on YouTube SPA navigation — skip it when
  // og:url shows a different video ID (isStaleByOgUrl), falling through to
  // document.title which YouTube updates first. Strip "- YouTube" for a clean title.
  const resolvedTitle = (() => {
    const fromJsonLd = strVal(jsonLd, 'name')
    if (fromJsonLd) return fromJsonLd
    const fromOg = getMeta('og:title')
    if (fromOg && !isStaleByOgUrl) return fromOg.trim()
    const fromDoc = document.title
      .trim()
      .replace(/\s*[-–]\s*YouTube\s*$/, '')
      .trim()
    return fromDoc || fromOg?.trim() || location.href
  })()

  return {
    item_type: 'video',
    title: resolvedTitle,
    source_url: location.href,
    plain_text: [metadata.description, video_tags?.join(', ')].filter(Boolean).join('\n'),
    metadata,
  }
}

export function extractProduct(): ProductResult {
  const jsonLd = findJsonLdByType('Product') ?? {}
  const offer = (jsonLd['offers'] as Record<string, unknown> | undefined) ?? {}

  // Fallbacks for Price/Currency (e.g. Amazon, Twitter cards)
  let price = numVal(offer, 'price')
  if (price === undefined) {
    const metaPrice = getMeta('product:price:amount') || getMeta('twitter:data1')
    if (metaPrice) {
      // Strip currency symbols/commas for parseFloat
      const normalized = metaPrice.replace(/[^\d.]/g, '')
      price = parseFloat(normalized)
      if (isNaN(price)) price = undefined
    }
  }

  let currency = strVal(offer, 'priceCurrency')
  if (!currency) {
    currency = getMeta('product:price:currency') || getMeta('og:price:currency')
  }

  // DOM Fallbacks (Amazon, etc.)
  const domTitle = document.querySelector('#productTitle, h1.product-title')?.textContent?.trim()
  const domBrand = document
    .querySelector('#bylineInfo, .brand-link, [data-brand]')
    ?.textContent?.trim()

  const metadata: ProductMetadata = {
    ...buildCommonMeta(),
    schema_type: 'Product',
    description:
      strVal(jsonLd, 'description') ?? getMeta('og:description') ?? getMeta('description'),
    price,
    currency,
    brand:
      strVal((jsonLd['brand'] as Record<string, unknown>) ?? {}, 'name') ??
      strVal(jsonLd, 'brand') ??
      (domBrand || undefined),
    availability: strVal(offer, 'availability') ?? getMeta('product:availability'),
    rating: numVal((jsonLd['aggregateRating'] as Record<string, unknown>) ?? {}, 'ratingValue'),
    review_count: numVal(
      (jsonLd['aggregateRating'] as Record<string, unknown>) ?? {},
      'reviewCount'
    ),
  }

  return {
    item_type: 'product',
    title: resolveTitle(domTitle || strVal(jsonLd, 'name')),
    source_url: location.href,
    plain_text: [metadata.description, metadata.brand].filter(Boolean).join(' — '),
    metadata,
  }
}

export function extractRecipe(): RecipeResult {
  const jsonLd = findJsonLdByType('Recipe') ?? {}

  // recipeInstructions can be string | HowToStep[] | HowToSection[]
  function flattenInstructions(raw: unknown): string[] {
    if (typeof raw === 'string') return [raw]
    if (!Array.isArray(raw)) return []
    return raw.flatMap((item) => {
      if (typeof item === 'string') return [item]
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        if (obj['@type'] === 'HowToSection') return flattenInstructions(obj['itemListElement'])
        return [strVal(obj, 'text') ?? ''].filter(Boolean)
      }
      return []
    })
  }

  const ingredients = (() => {
    const raw = jsonLd['recipeIngredient']
    if (Array.isArray(raw))
      return (raw as unknown[]).filter((s): s is string => typeof s === 'string')
    return undefined
  })()

  const instructions = flattenInstructions(jsonLd['recipeInstructions'])

  const metadata: RecipeMetadata = {
    ...buildCommonMeta(),
    schema_type: 'Recipe',
    description: strVal(jsonLd, 'description') ?? getMeta('og:description'),
    author:
      strVal((jsonLd['author'] as Record<string, unknown>) ?? {}, 'name') ??
      strVal(jsonLd, 'author'),
    ingredients,
    instructions: instructions.length > 0 ? instructions : undefined,
    yield: strVal(jsonLd, 'recipeYield'),
    prep_time: strVal(jsonLd, 'prepTime'),
    cook_time: strVal(jsonLd, 'cookTime'),
    total_time: strVal(jsonLd, 'totalTime'),
    cuisine: strVal(jsonLd, 'recipeCuisine'),
    calories: numVal((jsonLd['nutrition'] as Record<string, unknown>) ?? {}, 'calories'),
    rating: numVal((jsonLd['aggregateRating'] as Record<string, unknown>) ?? {}, 'ratingValue'),
  }

  return {
    item_type: 'recipe',
    title: resolveTitle(strVal(jsonLd, 'name')),
    source_url: location.href,
    plain_text: [metadata.description, ingredients?.join(', ')].filter(Boolean).join('\n'),
    metadata,
  }
}

/**
 * Given a raw image URL (from the context-menu info.srcUrl) and the matching
 * <img> element, return the highest-resolution URL available.
 *
 * Resolution order:
 *   1. Largest `srcset` descriptor (by width `w` or density `x`).
 *   2. `data-src` attribute (lazy-load pattern where img.src is a placeholder).
 *   3. Original rawUrl from the context menu.
 */
function resolveBestImageUrl(rawUrl: string, img: HTMLImageElement | null): string {
  if (img?.srcset) {
    // Parse "url 800w, url 1600w, ..." or "url 1x, url 2x, ..."
    const candidates = img.srcset
      .split(',')
      .map((part) => {
        const [url, descriptor = '1x'] = part.trim().split(/\s+/)
        const isWidth = descriptor.endsWith('w')
        const value = parseFloat(descriptor)
        return { url: url.trim(), value: isNaN(value) ? 1 : value, isWidth }
      })
      .filter((c) => c.url)

    if (candidates.length > 0) {
      // Prefer the largest descriptor value (widest or highest density)
      const best = candidates.reduce((a, b) => (b.value > a.value ? b : a))
      // Resolve to absolute URL
      try {
        return new URL(best.url, location.href).href
      } catch {
        // Malformed URL — fall through
      }
    }
  }

  // Lazy-load: data-src holds the real URL; img.src is a tiny placeholder
  if (img?.dataset.src) {
    try {
      return new URL(img.dataset.src, location.href).href
    } catch {
      // Fall through
    }
  }

  return rawUrl
}

export function extractImage(imageUrl: string): ImageResult {
  // Find the <img> element matching the URL to get alt text, srcset, and dimensions.
  // Also try elements whose data-src matches, for lazy-loaded images.
  const img =
    document.querySelector<HTMLImageElement>(`img[src="${imageUrl}"]`) ??
    document.querySelector<HTMLImageElement>(`img[data-src="${imageUrl}"]`) ??
    // srcset candidate: the context-menu URL may match one entry in srcset
    Array.from(document.querySelectorAll<HTMLImageElement>('img[srcset]')).find((el) =>
      el.srcset.includes(imageUrl)
    ) ??
    null

  const resolvedUrl = resolveBestImageUrl(imageUrl, img)
  const altText = img?.alt?.trim() || undefined
  const mimeType = resolvedUrl.match(/\.(jpe?g|png|gif|webp|svg|avif)(\?|$)/i)?.[1]
    ? `image/${resolvedUrl.match(/\.(jpe?g|png|gif|webp|svg|avif)(\?|$)/i)![1].replace('jpg', 'jpeg')}`
    : undefined

  const metadata: ImageMetadata = {
    ...buildCommonMeta(),
    alt_text: altText,
    source_page_title: document.title.trim() || undefined,
    original_width: img?.naturalWidth || undefined,
    original_height: img?.naturalHeight || undefined,
    mime_type: mimeType,
  }

  // Title derivation: alt → filename → page title → timestamp
  const filename = resolvedUrl
    .split('/')
    .pop()
    ?.split('?')[0]
    ?.replace(/\.[^.]+$/, '')
  const title =
    altText ||
    (filename && /^[a-z0-9_-]+$/i.test(filename) ? filename : undefined) ||
    document.title.trim() ||
    new Date().toISOString()

  return {
    item_type: 'image',
    title,
    source_url: location.href,
    image_url: resolvedUrl,
    metadata,
  }
}

export function extractHighlight(): HighlightResult | null {
  const selection = window.getSelection()
  const text = selection?.toString().trim()
  if (!text) return null

  // Gather surrounding context: walk up to find a parent paragraph/block
  let surroundingContext: string | undefined
  const anchorNode = selection?.anchorNode
  if (anchorNode) {
    const block =
      anchorNode.nodeType === Node.TEXT_NODE
        ? anchorNode.parentElement?.closest('p, li, blockquote, td, h1, h2, h3, h4')
        : (anchorNode as Element).closest?.('p, li, blockquote, td, h1, h2, h3, h4')
    if (block) {
      const full = block.textContent?.trim() ?? ''
      if (full.length > text.length && full.length < 2000) {
        surroundingContext = full
      }
    }
  }

  const metadata: HighlightMetadata = {
    ...buildCommonMeta(),
    source_page_title: document.title.trim() || undefined,
    surrounding_context: surroundingContext,
  }

  return {
    item_type: 'highlight',
    title: text.length > 80 ? text.slice(0, 77) + '…' : text,
    source_url: location.href,
    plain_text: text,
    metadata,
  }
}

// ─── Main extraction dispatcher ───────────────────────────────────────────────

function extractPage(): ExtractionResult {
  const type = detectType()
  switch (type) {
    case 'video':
      return extractVideo()
    case 'product':
      return extractProduct()
    case 'recipe':
      return extractRecipe()
    default:
      return extractArticle()
  }
}

// ─── Message listener ─────────────────────────────────────────────────────────

// Synchronously register listener at module load time
chrome.runtime.onMessage.addListener(
  (message: ContentRequest, _sender, sendResponse: (result: ExtractionResult | null) => void) => {
    try {
      switch (message.kind) {
        case 'extract.page':
          sendResponse(extractPage())
          break

        case 'extract.highlight':
          sendResponse(extractHighlight())
          break

        case 'extract.image':
          sendResponse(extractImage(message.imageUrl))
          break

        default:
          return false // not handled
      }
    } catch (err) {
      console.error('[Content] Extraction error:', err)
      sendResponse(null)
    }
    return false // responses are synchronous (Readability is sync)
  }
)

// Export onExecute for crxjs loader (no-op, listener already registered above)
export function onExecute() {
  // Listener is already registered synchronously above
}
