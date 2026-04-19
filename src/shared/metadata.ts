// ItemMetadata — the typed shape stored in items.metadata_json for each item type.
//
// All fields are optional: extraction is best-effort and depends on what the source
// page provides. Phase 2 (embedder) adds additional fields (dominant_colors,
// clip_labels) after CLIP inference.
//
// When reading from SQLite: JSON.parse(row.metadata_json ?? 'null') as ItemMetadata | null
// When writing: JSON.stringify(metadata)

// ─── Common ───────────────────────────────────────────────────────────────────

/** OpenGraph and schema.org fields present on most pages. */
type MetadataCommon = {
  /** OpenGraph og:title */
  og_title?: string
  /** OpenGraph og:description or schema.org description */
  og_description?: string
  /** OpenGraph og:image URL */
  og_image?: string
  /** OpenGraph og:site_name */
  og_site_name?: string
  /** schema.org @type value, e.g. "Article", "Product", "Recipe", "VideoObject" */
  schema_type?: string
  /** Zero-shot CLIP scene/object labels, e.g. ["outdoor", "mountain"] */
  clip_labels?: string[]
}

// ─── Per-type metadata ────────────────────────────────────────────────────────

export type ArticleMetadata = MetadataCommon & {
  /** schema.org Article.author or byline extracted from DOM */
  author?: string
  /** ISO 8601 date from schema.org Article.datePublished */
  published_date?: string
  /** schema.org description or og:description — preferred text for embedding */
  description?: string
  /** Approximate word count of plain_text */
  word_count?: number
}

export type VideoMetadata = MetadataCommon & {
  /** Channel or uploader name from schema.org VideoObject.author / page DOM */
  channel_name?: string
  /** schema.org VideoObject.description or og:description */
  description?: string
  /** Duration in seconds from schema.org VideoObject.duration (parsed from ISO 8601) */
  duration?: number
  /** ISO 8601 upload date from schema.org VideoObject.uploadDate */
  upload_date?: string
  /** Embeddable playback URL (e.g. YouTube embed URL) for in-panel playback */
  embed_url?: string
  /** Tags/keywords from the source page (schema.org keywords or meta) */
  video_tags?: string[]
}

export type ProductMetadata = MetadataCommon & {
  /** schema.org Product.description */
  description?: string
  /** Numeric price from schema.org Offer.price */
  price?: number
  /** ISO 4217 currency code, e.g. "USD" */
  currency?: string
  /** schema.org Product.brand or Brand.name */
  brand?: string
  /** schema.org Offer.availability, e.g. "InStock" */
  availability?: string
  /** Aggregate rating value (0–5) */
  rating?: number
  /** Number of reviews */
  review_count?: number
}

export type RecipeMetadata = MetadataCommon & {
  /** schema.org Recipe.description */
  description?: string
  /** schema.org Recipe.author */
  author?: string
  /** Ingredient strings from schema.org Recipe.recipeIngredient */
  ingredients?: string[]
  /**
   * Instruction strings from schema.org Recipe.recipeInstructions.
   * HowToStep / HowToSection objects are flattened to plain strings at extraction time.
   */
  instructions?: string[]
  /** Serving yield from schema.org Recipe.recipeYield */
  yield?: string
  /** ISO 8601 duration, e.g. "PT15M" */
  prep_time?: string
  cook_time?: string
  total_time?: string
  /** schema.org Recipe.recipeCuisine */
  cuisine?: string
  /** Calories per serving from schema.org NutritionInformation.calories */
  calories?: number
  /** Aggregate rating value */
  rating?: number
}

export type ImageMetadata = MetadataCommon & {
  /** img.alt text at the time of save */
  alt_text?: string
  /** Title of the page where the image was saved from */
  source_page_title?: string
  /** Original image pixel width (if available from DOM) */
  original_width?: number
  /** Original image pixel height (if available from DOM) */
  original_height?: number
  /** MIME type from Content-Type or file extension heuristic */
  mime_type?: string
  // ── Phase 2 fields (written by embedder in M5/M6, absent until then) ────────
  /** Dominant color bucket name, e.g. "blue", "red" (set by CLIP zero-shot at Phase 2) */
  dominant_color?: string
}

export type HighlightMetadata = MetadataCommon & {
  /** Title of the page where the text was highlighted */
  source_page_title?: string
  /**
   * One sentence of surrounding context (before + after the selection).
   * Used for embedding — gives semantic context beyond the raw quote.
   */
  surrounding_context?: string
}

// ─── Union ────────────────────────────────────────────────────────────────────

export type ItemMetadata =
  | ArticleMetadata
  | VideoMetadata
  | ProductMetadata
  | RecipeMetadata
  | ImageMetadata
  | HighlightMetadata
