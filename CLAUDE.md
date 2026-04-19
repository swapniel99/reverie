# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Reverie

A local-first Manifest V3 Chrome extension for frictionless capture and semantic retrieval of web content. All processing, storage, and ML inference happen entirely on-device — no user data leaves the browser.

## Project Docs

- `docs/PRD.md` — product requirements, data schema, performance targets, KPIs
- `docs/ARCHITECTURE.md` — component design, storage tiers, indexing pipeline, search, messaging protocol, model upgrade procedure
- `docs/PLAN.md` — milestone-based development plan (M0–M9), each with exit criteria

## Commands

```bash
pnpm dev          # watch-mode build → dist/ (load dist/ as unpacked extension in chrome://extensions)
pnpm build        # production build → dist/ + reverie.zip
pnpm typecheck    # tsc --noEmit (both src and node configs)
pnpm lint         # ESLint + Prettier check
pnpm test         # unit tests (Vitest)
pnpm test:e2e     # e2e tests (Playwright, requires real Chrome profile)
pnpm test:bench   # performance benchmarks (Vitest bench, CI-gated)

# Run a single unit test file
pnpm test tests/unit/port.test.ts

# Run a single Playwright test
pnpm test:e2e --grep "test name"
```

> M0–M6 are complete. All commands above are available.

**E2E prerequisite:** `pnpm test:e2e` runs against `dist/` — always run `pnpm build` first. Playwright uses `headless: false`; on Linux CI wrap with `xvfb-run`.

**Dev workflow:** `pnpm dev` runs `vite build --watch` — there is no dev server. Load `dist/` as an unpacked extension in `chrome://extensions`, then reload the extension after each build cycle.

## Tech Stack

| Layer | Choice |
| :--- | :--- |
| Bundler | Vite + `@crxjs/vite-plugin` |
| Language | TypeScript strict mode |
| UI | Preact + TailwindCSS (side panel + options page) |
| Storage | SQLite Wasm (`@sqlite.org/sqlite-wasm`) over OPFS, IndexedDB for thumbnails, Cache API for model weights |
| ML | Transformers.js — Jina CLIP v1 (`swapniel99/jina-clip-v1`), FP16 (WebGPU) or Q4 (WASM) |
| Vector index | Flat in-memory CPU (cosine dot-product), rebuilt from SQLite on wake-up |
| Full-text search | FlexSearch, persisted to OPFS |
| Tests | Vitest (unit), Playwright (e2e with real Chrome profile) |

## UI Theming

All visual design decisions live in one place: `src/shared/tokens.css`. This is the only file to edit when experimenting with themes, palettes, or motion timing — components never hardcode colors, durations, or easing.

**How it works:**
- `src/shared/tokens.css` defines CSS custom properties for both `:root` (light) and `.dark` themes
- `tailwind.config.js` maps those vars to semantic Tailwind classes via the `<alpha-value>` pattern — enabling opacity modifiers like `bg-accent/50`
- Dark mode is toggled by adding/removing `class="dark"` on `<html>`

**Semantic color classes** (use these, not raw Tailwind palette classes like `bg-indigo-600`):

| Class | Purpose |
| :--- | :--- |
| `bg-bg` | Page background |
| `bg-surface` | Card / panel background |
| `bg-surface-raised` | Elevated surfaces (dropdowns, tooltips) |
| `text-text-primary` | Primary text |
| `text-text-secondary` | Muted / supporting text |
| `text-text-tertiary` | Placeholder / disabled text |
| `border-border` | Default border |
| `border-border-strong` | Emphasized border |
| `bg-accent` / `text-accent-fg` | Primary action (buttons, links) |
| `bg-accent-hover` | Hover state for accent |
| `bg-accent-subtle` | Low-emphasis accent tint |
| `text-success` / `text-warning` / `text-error` | Status colors |

**Animation classes** (keyframes defined in `tailwind.config.js`, timings from tokens):

| Class | Use case |
| :--- | :--- |
| `animate-card-in` | Grid card entrance (scale + fade) |
| `animate-fade-in` | Generic fade |
| `animate-slide-up` | Panels, sheets sliding up |
| `animate-slide-in-right` | Detail views, drawers |
| `animate-badge-in` | Status badges appearing on cards |
| `animate-pulse-soft` | "Indexing…" / loading states |

Transition utilities use the same tokens: `transition-colors duration-fast ease-smooth`.

To experiment with a new theme: change the CSS var values in `src/shared/tokens.css` under `:root` or `.dark` — all components update automatically.

## Source Structure

```
src/
  background/        # Service worker — event routing, job queue orchestration, MV3 wake-up recovery,
                     #   fetch proxy (COOP/COEP headers for offscreen doc; CORP headers for cross-origin images/videos)
  offscreen/         # Offscreen document — SQLite Wasm, vector search, FlexSearch, Transformers.js (CLIP)
    index.ts         # Message router; handles all db.* and backend.detect kinds
    db.ts            # DatabaseClient (Worker bridge) + Repository (typed data access)
    sqlite-worker.ts # Dedicated Web Worker — runs SQLite Wasm via OPFS sync access handles
    thumbnail-store.ts  # IndexedDB helper for image/video thumbnail blobs
    clip.ts          # Transformers.js CLIP wrapper — backend selection (WebGPU/WASM), encodeText/encodeImage
    clip-labels.ts   # Extracts human-readable CLIP labels from image embeddings
    vector-index.ts  # Flat brute-force cosine index (addVector/updateVector/searchVectors); rebuilt from SQLite on wake-up
    text-index.ts    # FlexSearch wrapper — addDocument/removeDocument/searchDocuments; serialized to OPFS
    search.ts        # Hybrid search pipeline: CLIP encode → vector k=50 + text k=50 → pre-fusion filter → RRF → fetch rows
    image-metadata.ts # Extracts dominant colors and other visual metadata from images
    job-executor.ts  # Executes embed/reindex jobs from the jobs queue
  content/
    index.ts         # Content script — Readability extraction, DOMPurify, schema.org/OpenGraph parsing,
                     #   type detection, selection capture. Exports ExtractionResult (discriminated union)
                     #   and ContentRequest types used by the background ↔ content boundary.
  panel/             # Side panel UI (Preact) — production grid/detail/search UI (M4)
    App.tsx          # Root component — view router (grid/detail/focus), item state, job-status port
    components/
      GridView.tsx   # Masonry grid with filter bar (item_type, date preset) + pinned strip
      ItemCard.tsx   # Individual grid card with status badge and pin toggle
      DetailView.tsx # Full item detail — metadata, tags, pin, open-in-focus, inline title edit (all item types)
      FocusMode.tsx  # Distraction-free reading/editing of plain_text with save
      TagEditor.tsx  # Inline tag add/remove used by DetailView
      ThemeToggle.tsx # Light/dark mode toggle button
      DebugPanel.tsx # Dev-only clear-all + raw DB dump (hidden in production builds)
  options/           # Options page — onboarding, model download, backup/restore, storage controls
  shared/
    envelope.ts      # Typed Envelope<T> — all inter-component messaging
    messaging.ts     # sendMessage<TResponse, TPayload>() — typed sendMessage wrapper with timeout + AbortSignal
    port.ts          # StreamPort class — consumer-side chrome.runtime.Port wrapper for streaming events
    constants.ts     # Model ID, embedding dimension, quantization — read from schema_meta, never hardcoded
    schema.ts        # SQLite schema and migration runner
    metadata.ts      # Per-type metadata shapes (ArticleMetadata, ImageMetadata, etc.) stored as
                     #   items.metadata_json. Phase 2 fields (dominant_colors, clip_labels) are also here.
tests/
  unit/              # Vitest unit tests (mocked chrome APIs; no real browser)
  e2e/               # Playwright tests (require a real Chrome profile)
manifest.config.ts   # MV3 manifest (TypeScript, processed by @crxjs/vite-plugin — not a static manifest.json)
vite.config.ts       # offscreen/index.html added as explicit Rollup input (crxjs doesn't auto-detect it)
```

## Architecture Constraints — Non-Negotiable

These rules apply to every PR. Violating them breaks the architecture.

1. **Single compute host.** The offscreen document is the only component that may import SQLite Wasm, FlexSearch, or Transformers.js. The side panel and content scripts must never touch these directly.

2. **Transactional writes.** Any write that spans more than one row or store (SQLite + FlexSearch) must be wrapped so partial state is impossible on crash.

3. **No network surprises.** The CSP allows only the pinned Hugging Face mirror for `connect-src`. Image/video display fetches are handled by the service worker fetch proxy (which injects `CORP: cross-origin`), not by outbound XHR/fetch from extension pages. Every new dependency must be audited for runtime `fetch()` calls. The Playwright network audit test is the enforcement gate — it fails the build on unexpected outbound requests.

4. **Never hardcode model constants.** Embedding dimension, model ID, quantization, and `TEXT_MAX_LENGTH` (the tokenizer `max_length`) are read from `schema_meta` and a single constants module — never hardcoded elsewhere. This keeps the model upgrade path (ARCHITECTURE.md §12) cheap and allows tuning the token budget without a model change.

5. **60 FPS side panel.** The side panel thread must never block on inference or ranking. All heavy work goes to the offscreen document via `chrome.runtime.sendMessage`.

6. **Durable two-phase pipeline.** Phase 1 (capture + persist) must complete and ACK before Phase 2 (embed + index) starts. No save is ever lost. See ARCHITECTURE.md §4.

7. **Cross-origin isolation required.** The offscreen document must be served with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Without these, `SharedArrayBuffer` and OPFS sync access handles are unavailable, breaking SQLite Wasm.

## Messaging Protocol

All inter-component communication uses a typed envelope:

```ts
type Envelope<T = unknown> = {
  id: string;            // request correlation id
  kind: string;          // e.g. 'save.article', 'search.query', 'job.status'
  payload: T;
  target?: 'background' | 'offscreen'; // omit for SW; SW sets 'offscreen' when forwarding
};
```

Use `sendMessage<TResponse, TPayload>(kind, payload, options?)` from `shared/messaging.ts` — never call `chrome.runtime.sendMessage` directly. The service worker routes to the offscreen document based on `OFFSCREEN_KINDS` in `background/index.ts`; **add new offscreen-bound kinds to that set** or the service worker will throw `Unknown message kind`.

**Persistent ports** are used for critical operations that must survive service worker suspension:
- **Phase 1 persistence** — `src/background/index.ts` calls `persistPhase1()` which opens a named port (`'offscreen-persist'`) to the offscreen document. The offscreen document's `onConnect` listener (in `src/offscreen/index.ts`) receives the `db.phase1.save` message through the port and executes an atomic transaction. This is critical because content extraction can take 2–3 seconds, causing the service worker to suspend; a one-shot message would fail when the port closes.

**Streaming events** (job progress, model download) use `chrome.runtime.Port` via the `StreamPort` class in `shared/port.ts`. Connect from a page (panel, options) with `new StreamPort(name)` — the service worker's `chrome.runtime.onConnect` handler manages the other end. To push an event from the service worker to an open port, call `broadcastPort(name, envelope)` exported from `src/background/index.ts`.

## Storage Tiers

| Tier | Backing | Contents |
| :--- | :--- | :--- |
| SQLite Wasm + OPFS | OPFS sync access handles | `items`, `tags`, `item_tags`, `jobs`, `schema_meta` |
| OPFS (raw files) | OPFS | FlexSearch blob, backup exports |
| Memory | In-process | Vector index (rebuilt on offscreen wake-up from SQLite) |
| IndexedDB | Browser-managed | Image/video thumbnail blobs |
| Cache API | Browser-managed | CLIP model weights |

### Core Schema

```sql
CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    item_type TEXT CHECK(item_type IN ('article','image','video','product','recipe','highlight')),
    status TEXT CHECK(status IN ('pending_embedding','indexed','failed')),
    source_url TEXT,
    raw_html TEXT, cleaned_html TEXT, plain_text TEXT,
    embedding BLOB,             -- 512-dim (Q4 on WASM, FP32 on WebGPU)
    embedding_model_version TEXT NOT NULL,
    metadata_json TEXT,         -- schema.org, OpenGraph, extraction results
    tags_json TEXT,             -- denormalized cache of item_tags join
    thumbnail_blob_id TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    retry_count INTEGER DEFAULT 0
);

CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,         -- 'embed' | 'reindex'
    attempts INTEGER DEFAULT 0,
    next_run_at INTEGER NOT NULL,
    last_error TEXT,
    created_at INTEGER NOT NULL
);

-- schema_meta stores current_model_version and embedding_dim
CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

### SQLite Worker Layer

The SQLite database is accessed exclusively through a two-layer stack:

1. **`offscreen/sqlite-worker.ts`** — a dedicated Web Worker that owns the `OpfsDb` handle. Exposes three operations over `postMessage`: `exec` (no return), `selectObjects` (returns rows), `run` (INSERT/UPDATE, returns last row id). Sends `{type:'ready'}` when init completes and `{type:'error'}` on failure.
2. **`offscreen/db.ts` → `DatabaseClient`** — promise-based bridge to the worker, correlating requests by UUID. Exposes `exec`, `selectObjects`, `run`, and `transaction()` (wraps `BEGIN/COMMIT/ROLLBACK`).
3. **`offscreen/db.ts` → `Repository`** — typed operations over `items`, `tags`, and `jobs`. All multi-row writes go through `client.transaction()`.

Never bypass this stack. The worker must be the only opener of the OPFS database file.

## Indexing Pipeline (Two-Phase)

**Phase 1** (sync, durable): content script → service worker → offscreen → single SQLite transaction (`status=pending_embedding` + jobs row) → ACK

**Phase 2** (async, recoverable): job dispatcher polls `jobs WHERE next_run_at <= now` → CLIP embed → single transaction (update `items.embedding`, vector store add, FlexSearch insert, `status='indexed'`, delete jobs row) → serialize FlexSearch blob to OPFS on debounced 10s idle or 50 mutations

**Retry:** exponential backoff `2^attempts × 1s`, max 5 attempts → `status='failed'`; startup scans for stale pending jobs

## Search Pipeline

All in offscreen document:
1. `CLIP.encodeText(query)` → 512-dim vector
2. **Vector search** (CPU): `dotProduct` all embeddings (O(n·d) ≈ 5–15ms @ 10k items), partial-sort top-50
   - At ~50k items, CPU dot-product approaches the 150ms p95 budget. Future: GPU compute shader + lazy re-upload (API stays identical).
3. `FlexSearch.search(query, k=50)` (parallel text index)
4. **RRF fusion:** `score = Σ 1 / (60 + rank)` across both result sets
5. Apply filters (item_type, date range, tags)
6. `SQLite.fetch(ids)` → return ranked items with metadata

Side panel debounces at 120ms, cancels prior in-flight request by ID.

## Offscreen Document Lifecycle

The offscreen document is task-based, not persistent:
- Created (reason: `WORKERS` + `DOM_PARSER`) by the service worker on first job or query.
- On wake-up: Open SQLite, load CLIP model from Cache API, bootstrap vector index from `items.embedding` column (materialized as Map in-memory), initialize FlexSearch from OPFS blob.
- Kept alive while jobs are in flight or search is active.
- **Torn down after 5 minutes of idle** (no jobs, no queries). CLIP weights stay in Cache API; warm re-init is < 1s.

This means any startup code in the offscreen document must be idempotent — it runs on every wake-up. Vector index is rebuilt, never persisted.

## Model Upgrade Procedure

When the extension ships a new CLIP model version, the entire corpus must be re-embedded. The state machine (`idle → downloading → reembedding → cutover → done`) lives in `schema_meta` and is resumable across service worker recycles. Key design points:

- A temporary `items.embedding_next BLOB` column holds new vectors until cutover; `items.embedding` serves search throughout.
- Reembedding uses batch size 32 per WebGPU dispatch and goes through the existing `jobs` queue with `kind = 'reindex'`.
- Cutover is a single SQLite transaction: copy `embedding_next → embedding`, update `schema_meta`. Vector index is rebuilt from SQLite on next search/wake-up.
- Old weights are retained in Cache API for 7 days to allow hotfix rollback.
- Items not yet re-embedded fall back to FlexSearch-only ranking during migration.

See ARCHITECTURE.md §12 for the full procedure.

## ML Model Details

Reverie uses **`swapniel99/jina-clip-v1`** (custom version) via Transformers.js, producing 512-dim embeddings. The model supports up to **8192 tokens** architecturally; the active limit is set via `constants.ts` (`TEXT_MAX_LENGTH`, default 512) and is intentionally configurable without a model change.

**Backend selection and quantization:**
- **WebGPU (primary):** Available if `navigator.gpu` and `gpu.requestAdapter()` succeed. Uses **FP16** for maximum accuracy with reasonable memory footprint. ~30–80ms per text embedding, ~80–150ms per image.
- **WASM fallback:** `resolveBackend()` in `clip.ts` (line 61) falls back to WASM if WebGPU unavailable. Uses **Q4** (4-bit quantization) for memory efficiency.
  - WASM+SIMD+threads: Requires `crossOriginIsolated` and `SharedArrayBuffer`. ~3–5x slower than WebGPU.
  - WASM single-thread: Legacy fallback. ~1–2 embeddings/sec.

Dtype selection in `clip.ts` (line 91): hardcoded via `DEFAULT_QUANTIZATION` per backend choice. Update `constants.ts` to change default.

⚠️ **Image preprocessing is manual.** `AutoProcessor` does not support `JinaCLIPImageProcessor`. Images must be resized (shortest side → 224px), center-cropped to 224×224, normalized with Jina CLIP constants (mean `[0.48145466, 0.4578275, 0.40821073]`, std `[0.26862954, 0.26130258, 0.27577711]`), and passed as a `[1, 3, 224, 224]` float32 `Tensor` directly to `CLIPVisionModelWithProjection`.

## Library Docs

**Always use Context7 before writing code that touches:** Transformers.js, `@sqlite.org/sqlite-wasm`, `@crxjs/vite-plugin`, FlexSearch, `@mozilla/readability`, or DOMPurify. APIs in this stack move fast and training data may be stale.

## Testing Strategy

**Unit tests** (Vitest) cover isolated units: extraction helpers, database operations, type conversions, and messaging protocol.

**E2E tests** (Playwright) exercise real Chrome extension lifecycle and user workflows. Critical for detecting **timing-sensitive bugs** that unit tests miss:
- Service worker suspension during async operations (e.g., long extractions)
- Port lifecycle and closure timing
- Message delivery guarantees across component boundaries

**M3 Testing Note:** When Phase 1 saves were failing with "message port closed before a response was received," unit tests all passed. The root cause was service worker suspension during extraction operations. **The issue only surfaced in e2e tests** because they exercise real async timing and actual Chrome message passing. Unit tests mock these APIs and don't simulate suspension. Always add e2e tests for features that involve service worker coordination or long-running async operations.

## Development Order

See `docs/PLAN.md` for the full milestone breakdown. Milestones are ordered by dependency:

| Milestone | Description | Status |
| :--- | :--- | :--- |
| M0 | Toolchain & repo scaffolding | ✅ Done |
| M1 | Messaging skeleton | ✅ Done |
| M2 | Storage layer (SQLite + OPFS) | ✅ Done |
| M3 | Capture pipeline Phase 1 | ✅ Done |
| M4 | Side panel shell UI | ✅ Done |
| M5 | ML runtime + CLIP | ✅ Done |
| M6 | Phase 2 indexing + job queue | ✅ Done |
| M7 | Hybrid search | ✅ Done |
| M8 | Portability + backup | 🔲 Next |
| M9 | Performance gates + RC | 🔲 |

Each milestone has **Exit criteria** — if they can't be checked off, the milestone isn't done.

## Performance Targets (CI-gated)

| Metric | Budget |
| :--- | :--- |
| Search p95 (10k items) | 150ms |
| Text embed p50 warm | 80ms |
| Image embed p50 warm | 150ms |
| Model warm start | 1s |
| UI frame | 16ms |

Reference device: M1 MacBook Air, Chrome stable, 10k-item corpus. Regressions fail the build.
