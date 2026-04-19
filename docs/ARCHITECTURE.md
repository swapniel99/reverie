# Reverie Technical Architecture

This document describes the technical architecture of the Reverie Chrome extension, derived from the requirements in [PRD.md](PRD.md). Reverie is a local-first, Manifest V3 Chrome extension for frictionless capture and semantic retrieval of web content. All processing, storage, and inference happen on-device.

## 1. System Overview

Reverie is structured as a set of cooperating browser-bound components with clear separation between event handling, compute, storage, and UI. The architecture is designed around three hard constraints:

1. **Manifest V3 lifecycle** — service workers are ephemeral; long-running work must be offloaded.
2. **Local-first** — no user content leaves the device; only signed model weights are fetched from trusted CDNs.
3. **60 FPS UI** — the side panel thread must never block on inference or ranking.

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────────┐
│ Content Scripts │────▶ │  Service Worker  │────▶ │ Offscreen Document  │
│  (per-tab DOM)  │      │ (router + queue) │      │ (CLIP, ANN, FTS)    │
└─────────────────┘      └──────────────────┘      └─────────────────────┘
                                  │                          │
                                  ▼                          ▼
                          ┌──────────────────────────────────────┐
                          │   OPFS / SQLite Wasm / IndexedDB     │
                          │   (metadata, vectors, thumbnails)    │
                          └──────────────────────────────────────┘
                                  ▲
                                  │
                          ┌──────────────────┐
                          │    Side Panel    │
                          │  (React/Preact)  │
                          └──────────────────┘
```

## 2. Component Responsibilities

| Component | Responsibility | Lifetime |
| :--- | :--- | :--- |
| **Service Worker** | Event routing, command dispatch, durable job queue orchestration, MV3 wake-up recovery | Ephemeral |
| **Offscreen Document** | CLIP inference (WebGPU), ANN index, FlexSearch, rank fusion, SQLite Wasm host | Task-based |
| **Content Script** | DOM scraping, Readability extraction, selection capture, context menu hooks | Page-bound |
| **Side Panel UI** | Search, grid, detail view, Focus Mode, Top of Mind, settings | While open |
| **Options Page** | Onboarding, model download, backup/restore, storage controls | On demand |

### 2.1 Service Worker

The service worker is the router. It owns:

- `chrome.runtime.onMessage` handlers from content scripts and the side panel.
- Context menu registration ("Save Image", "Capture Screenshot", "Save Highlight").
- The **offscreen document lifecycle**: creation with reason `WORKERS` + `DOM_PARSER`, keep-alive during active jobs, teardown on idle.
- **Job queue dispatch**: reads `pending_embedding` rows from SQLite on wake-up, pushes them to the offscreen document, handles timeouts.
- **Fetch proxy** (via `self.addEventListener('fetch')`):
  1. Offscreen document requests — injects `COOP: same-origin` + `COEP: require-corp` response headers, enabling `crossOriginIsolated` for `SharedArrayBuffer` and OPFS sync access.
  2. Cross-origin image/video subresources — injects `Cross-Origin-Resource-Policy: cross-origin` so the side panel can display images from external origins without CORB blocking.

It holds no state beyond what the browser gives it. All durable state is in SQLite.

### 2.2 Offscreen Document

The offscreen document is the single compute host. It runs in a hidden HTML page that owns:

- **Transformers.js CLIP pipeline** — text and image encoders, WebGPU-first with WASM/SIMD fallback.
- **SQLite Wasm** with OPFS VFS, opened via a dedicated Web Worker using synchronous access handles.
- **Vector search** (CPU flat index, O(n·d) cosine dot-product) rebuilt in-memory from SQLite on wake-up.
- **FlexSearch** full-text index over `title` + `plain_text` + `tags`, persisted to OPFS.
- **Rank fusion** via Reciprocal Rank Fusion over vector + text results.

All inference, ranking, and index mutation happens here. The side panel never touches SQLite or the indexes directly — it communicates exclusively via `chrome.runtime.sendMessage` with typed request/response envelopes.

### 2.3 Content Scripts

Injected on demand (not persistently) to:

1. Extract article content using `@mozilla/readability` on a cloned document.
2. Sanitize HTML with `DOMPurify` before sending to the service worker.
3. Read schema.org / JSON-LD / OpenGraph metadata for type detection.
4. Capture user selections for highlight saves.
5. Resolve image sources (handling `srcset`, lazy-loaded `data-src`, CORS).

Content scripts never write to storage. They send a single payload to the service worker and terminate.

### 2.4 Side Panel

A Preact (or React) SPA rendered in the MV3 side panel. It:

- Issues search queries to the offscreen document and renders ranked results.
- Renders the grid, detail view, Top of Mind pinned strip, and Focus Mode editor.
- Subscribes to job status events so cards transition `Indexing… → Ready` without a poll loop.
- Does zero ranking or embedding work; maintains a 16ms frame budget.

## 3. Data Architecture

### 3.1 Storage Tiers

All tiers share a single per-origin quota (~60% of total disk on Chromium). Budgeting is a single pool.

| Tier | Backing | Contents |
| :--- | :--- | :--- |
| **SQLite Wasm + OPFS** | OPFS VFS with sync access handles | `items`, `tags`, `item_tags`, `jobs`, `embeddings_meta` |
| **OPFS (raw files)** | OPFS | FlexSearch blob, backup exports |
| **Memory** | In-process | Vector index (rebuilt from SQLite on offscreen wake-up) |
| **IndexedDB** | Browser-managed | Image/video thumbnail blobs (keyed by `thumbnail_blob_id`) |
| **Cache API** | Browser-managed | CLIP model weights |

The extension calls `navigator.storage.persist()` during onboarding to opt into persistent mode and avoid eviction.

### 3.2 Schema

The authoritative schema is defined in [PRD.md §Item Schema](PRD.md#item-schema). Two additional tables live alongside it to support the pipeline:

```sql
CREATE TABLE jobs (
    id            INTEGER PRIMARY KEY,
    item_id       INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK(kind IN ('embed', 'reindex')),
    attempts      INTEGER NOT NULL DEFAULT 0,
    next_run_at   INTEGER NOT NULL,
    last_error    TEXT,
    created_at    INTEGER NOT NULL
);

CREATE INDEX idx_jobs_next_run ON jobs(next_run_at) WHERE attempts < 5;
CREATE INDEX idx_items_status  ON items(status);
CREATE INDEX idx_items_type    ON items(item_type, created_at DESC);
```

Embeddings are stored inline in `items.embedding` as a `BLOB` (512-dim, Q4 on WASM / FP16 on WebGPU). The vector index is not persisted — it is rebuilt in-memory from the `items.embedding` column on offscreen document wake-up.

### 3.3 Tag Denormalization

`tags_json` on `items` is a denormalized cache of the `item_tags` join, maintained in the same transaction as the tag mutation. This avoids a JOIN on every grid render. The `tags` / `item_tags` pair remains the source of truth for aggregate queries (tag cloud, filter counts).

## 4. Indexing Pipeline

The durable two-phase pipeline is the load-bearing correctness guarantee: **no user save is ever lost, even if the offscreen document dies mid-inference.**

```
[Capture] → [Parse & Clean] → [Persist (Phase 1)] ─────ACK──────▶ User
                                     │
                                     ▼
                              [Job enqueue]
                                     │
                                     ▼
                            [Embed (Phase 2)] ──▶ [Index] ──▶ status=indexed
                                     │
                               (failure)
                                     │
                                     ▼
                        [Backoff + retry, max 5]
```

**Phase 1 (synchronous, user-visible)**
1. Content script extracts content via `chrome.tabs.sendMessage` (fast, < 3s).
2. Service worker opens a persistent `chrome.runtime.Port` to the offscreen document and sends the Phase 1 save payload. This port-based approach is **critical for durability**: the service worker may be suspended during extraction, and a one-shot message would fail when the port closes. A persistent port survives suspension, ensuring the write completes.
3. The offscreen document executes a single SQLite transaction in a `client.transaction()` block: insert `items` row with `status = 'pending_embedding'` and a `jobs` row with `kind = 'embed'` and `next_run_at = now`. Both writes must succeed or both are rolled back (Architecture Constraint #2).
4. The offscreen document sends the response through the port with both `itemId` and `jobId`.
5. The service worker broadcasts a `job.status` event to the side panel via the `job-status` port. The side panel renders a card with the item's title, type, and "Indexing…" badge.
6. The user sees the card immediately; save is durable in SQLite.

**Phase 2 (asynchronous, recoverable)**
1. The offscreen document pulls the next due job, loads the CLIP model (warm cache after first run), and computes the embedding.
2. In one SQLite transaction: `items.embedding` is updated, the vector store and FlexSearch indexes are updated, `items.status = 'indexed'`, and the `jobs` row is deleted.
3. The FlexSearch blob is serialized to OPFS on a debounced schedule (10s idle or 50 mutations, whichever first). Vector index is in-memory only — rebuild on next offscreen wake-up.

**Failure handling**
- The service worker tracks each dispatch with a 30s message-response timeout. On timeout, `jobs.attempts++` and `next_run_at = now + 2^attempts * 1s` (capped at 5 attempts).
- On extension startup (service worker wake-up), the worker scans for any `jobs` rows with `next_run_at <= now` and resumes dispatch.
- Items that exhaust retries flip to `status = 'failed'` and surface in the UI with a manual retry affordance.

## 5. Machine Learning Pipeline

### 5.1 Model Selection and Loading

Reverie uses **`swapniel99/jina-clip-v1`** (custom version) via Transformers.js, giving a shared 512-dim text/image embedding space. The model supports up to **8192 tokens** architecturally; the active limit is controlled by `TEXT_MAX_LENGTH` in `constants.ts` (default: 512, configurable without a model change). Weights are fetched once from Hugging Face and cached via the Cache API.

**Quantization & Backend Strategy:** 
- **WebGPU (primary):** FP16 for maximum accuracy with reasonable memory footprint (~30–80ms per text embed, ~80–150ms per image)
- **WASM fallback:** Q4 (4-bit) for memory efficiency (~3–5x slower than WebGPU, legacy single-thread fallback ~1–2 embeddings/sec)

**Image preprocessing:** `AutoProcessor` does not support `JinaCLIPImageProcessor`. Images must be manually preprocessed: resize (shortest side → 224px, bicubic), center-crop to 224×224, normalize with Jina CLIP constants (mean `[0.48145466, 0.4578275, 0.40821073]`, std `[0.26862954, 0.26130258, 0.27577711]`), and passed as a `[1, 3, 224, 224]` float32 `Tensor` to `CLIPVisionModelWithProjection`.

First-run download is ~40–60 MB (Q4) to ~150 MB (FP32) and gated behind an onboarding progress screen.

### 5.2 Backend Selection

At offscreen-document initialization (in `clip.ts`):

```ts
const backend = await resolveBackend(); // WebGPU if available, else WASM
const dtype = backend === 'webgpu' ? 'fp16' : 'q4'; // FP16 for max quality, Q4 for memory
```

Backend detection priority:
1. **WebGPU** — if `navigator.gpu` and `gpu.requestAdapter()` succeeds → FP16
2. **WASM+SIMD+threads** — if `crossOriginIsolated` and `SharedArrayBuffer` → Q4
3. **WASM single-thread** — legacy fallback → Q4

Selected backend is logged to console on load: `[CLIP] Loading swapniel99/jina-clip-v1 — backend: webgpu, dtype: fp16`

### 5.3 Type Detection

Content type is resolved by a layered classifier, in order:

1. **Deterministic** — schema.org `@type` (`Article`, `Product`, `Recipe`, `VideoObject`), OpenGraph `og:type`, microdata.
2. **Heuristic** — Readability.js score > threshold → `article`; `<video>` or known video host → `video`; image-only context menu → `image`.
3. **Zero-shot CLIP** — only as a tiebreaker when deterministic and heuristic signals are ambiguous.

CLIP is explicitly *not* used for structured field extraction — it produces semantic vectors, not parses.

### 5.4 Text Preparation for Embedding

`swapniel99/jina-clip-v1` supports up to **8192 tokens** architecturally. The active limit is `TEXT_MAX_LENGTH` in `constants.ts` (default: 512), which controls the `max_length` passed to the tokenizer. This is intentionally configurable — raising it requires no model change, only tuning the constant against the embedding latency budget (80ms warm). Text items use a **title + full excerpt** strategy during Phase 2 embedding:

**By item type:**

| Type | Embedding Text | Fallback |
| :--- | :--- | :--- |
| **Article** | `title` + schema.org `description` or `og:description` | `title` + first ~500 words of `plain_text` |
| **Highlight** | The highlighted text itself (user-selected) | N/A |
| **Video** | `title` + video metadata `description` or `og:description` | `title` only |
| **Product** | `title` + schema.org `description` | `title` only |
| **Recipe** | `title` + ingredient list from schema.org | `title` + `description` metadata |
| **Image** | Weighted fusion: `normalize(0.75·imageEmb + 0.25·titleEmb)`. Color extraction uses image-only embedding; label classification uses the fused embedding. `IMAGE_EMBEDDING_WEIGHT` in `constants.ts` controls the ratio. | Text fallback via alt/filename/page title |

The combined text is tokenized with `max_length: TEXT_MAX_LENGTH` (from `constants.ts`), `padding: true`, `truncation: true`. At the default 512-token limit (~2000 characters), full metadata descriptions and substantial excerpts fit without semantic loss; the limit can be raised toward 8192 if benchmarks show a quality gain worth the latency cost.

**Rationale:** Keeping `TEXT_MAX_LENGTH` as a named constant rather than hardcoding 512 means the embedding budget can be tuned independently of a model change. The 512 default is a conservative starting point that fits the 80ms warm-embed budget; raising it is a one-line change with a benchmark gate.

The full `plain_text` and `cleaned_html` remain in SQLite for FlexSearch indexing and detail view rendering; no content is lost.

## 6. Search Architecture

### 6.1 Query Path

```
Side Panel          Offscreen Document                    Storage
    │                       │                                │
    │  query text ─────────▶│                                │
    │                       │ CLIP.encodeText(query)         │
    │                       │ Vector search (CPU) ───────────▶│ (in-memory from SQLite)
    │                       │ FlexSearch.search(q, k=50) ───▶│
    │                       │ RRF fusion + filters           │
    │                       │ SQLite.fetch(ids) ────────────▶│
    │◀────── ranked items ──│                                │
```

All of this runs in the offscreen document. The side panel issues a single message and receives a result set. Typing is debounced (120ms) and cancels any in-flight query via an `AbortSignal`-like request ID.

### 6.2 Rank Fusion

Reciprocal Rank Fusion with k=60:

```
score(item) = Σ 1 / (60 + rank_in_source(item))
```

over the ANN and FlexSearch result lists. Filters (`item_type`, date range, tags) are applied *before* fusion, against the candidate set from each source. The top 50 fused results are returned.

### 6.3 Visual Filters

Dominant colors (top 3) and zero-shot CLIP classifications for a small fixed label set (objects, scenes) are computed once at Phase 2 time and stored in `metadata_json`. Color queries match against quantized HSL buckets; scene/object queries match against the stored label list with a similarity threshold.

## 7. Messaging Protocol

All inter-component communication uses typed envelopes:

```ts
type Envelope<T = unknown> = {
  id: string;        // request correlation id
  kind: string;      // e.g. 'save.article', 'search.query', 'job.status'
  payload: T;
};
```

**One-shot messages** (`chrome.runtime.sendMessage`):
- Query-like operations: `ping`, `db.items.get`, `db.items.listPending`, `backend.detect`.
- Low-latency, fire-and-forget or request/response with timeout and optional cancellation.

**Persistent ports** (`chrome.runtime.Port`):
- **Phase 1 persistence** — The service worker opens a port to the offscreen document and sends the Phase 1 save (`db.phase1.save`) through it. This survives service worker suspension, which can occur during long content extraction operations. The port remains open until the offscreen document responds, ensuring the write completes even if the service worker is evicted mid-operation.
- **Streaming events** — Job status updates and model download progress stream to the side panel via ports (`job-status`, `debug` ports), allowing the UI to update in real-time without polling.

## 8. Security and Privacy

- **CSP** in the manifest scopes `connect-src` to `self` + the pinned Hugging Face model CDN only. `script-src` is `self` only. `img-src`, `frame-src`, and `media-src` allow `https:` so the panel can display thumbnails and link out to external content without inline data URIs.
- **`host_permissions: ['<all_urls>']`** — required for the service worker fetch proxy to intercept and re-serve cross-origin image/video requests with `Cross-Origin-Resource-Policy: cross-origin`.
- **No remote code** — Transformers.js and all dependencies are bundled.
- **DOMPurify** sanitizes any HTML before it touches the DOM in the distraction-free viewer.
- **Backup encryption** is opt-in: AES-GCM with a key derived from the user passphrase via PBKDF2 (≥600k iterations). The passphrase is never persisted.
- **Network audit** — a CI test boots the extension in a Puppeteer fixture, exercises save and search, and asserts that the only outbound requests go to the allowlisted CDN and thumbnail/image origins.

## 9. Resource Management

- **Idle teardown** — after 5 minutes with no jobs or search activity, the offscreen document is torn down. CLIP weights stay in the Cache API; the next cold start rehydrates from cache in under 1s.
- **Storage pressure** — a periodic check against `navigator.storage.estimate()` warns the user when Reverie is using more than 10% of total disk and offers pruning.
- **Batch embedding** — bulk imports (future roadmap) batch 32 items per WebGPU shader dispatch to amortize pipeline setup.

## 10. Build and Packaging

- **Bundler:** Vite + `@crxjs/vite-plugin` for MV3 manifest generation and HMR.
- **Language:** TypeScript, strict mode.
- **UI:** Preact (smaller bundle than React for equivalent API), TailwindCSS.
- **Workers:** Separate entry points for the offscreen document and the SQLite worker; bundled with `worker` type for cross-origin isolation.
- **Tests:** Vitest for unit, Playwright for end-to-end Chrome extension tests against a real profile.

## 11. Performance Budget

Targets from [PRD.md §Performance Benchmarks](PRD.md#performance-benchmarks) are enforced by a CI benchmark suite running against a 10k-item fixture corpus on a reference runner. Regressions fail the build:

| Stage | Budget |
| :--- | :--- |
| Search p95 (10k items) | 150ms |
| Text embed p50 (warm) | 80ms |
| Image embed p50 (warm) | 150ms |
| Model warm start | 1s |
| UI frame | 16ms |

## 12. Model Upgrade Procedure

The embedding model is **not user-configurable**. It is pinned by the extension version and can only change via an extension update. This keeps the search semantic space consistent across a given release and avoids a combinatorial matrix of user-selected models.

When a new extension version ships a different CLIP model (or a different quantization of the same model that changes output vectors), the entire stored corpus must be re-embedded. The procedure is designed to keep the app usable throughout and to survive browser shutdowns at any point.

### 12.1 Schema Support

Two fields exist from day one to make future upgrades safe:

- `items.embedding_model_version TEXT NOT NULL` — stamped by Phase 2 on every write.
- `schema_meta(key, value)` — holds the current default `embedding_model_version` and the migration state machine.

Shipping these in the MVP avoids a chicken-and-egg migration later.

### 12.2 Upgrade State Machine

On extension startup, the service worker compares the bundled model version against `schema_meta.current_model_version`. If they differ, the upgrade state machine runs:

```
idle → downloading → reembedding → cutover → done
         │               │             │
         └── failure ────┴─────────────┘ → rollback
```

1. **downloading** — New model weights are fetched into the Cache API alongside the old ones. Old weights are retained. Progress is surfaced in the side panel as a non-blocking banner.
2. **reembedding** — A bulk `jobs` sweep inserts `kind = 'reembed'` rows for every item. The existing durable queue handles dispatch, retry, and resumption across service worker recycles. New vectors are written to a side column `items.embedding_next BLOB`, leaving `items.embedding` intact. Batch size: 32 items per WebGPU dispatch.
3. **cutover** — Once every row has a non-null `embedding_next`, a single SQLite transaction:
   - Copies `embedding_next` → `embedding`, nulls `embedding_next`.
   - Updates `schema_meta.current_model_version`.
   - Vector index is rebuilt from the updated `embedding` column on next search or offscreen wake-up.
4. **done** — Old model weights remain in the Cache API for 7 days, then evicted. This window allows a hotfix release to roll back without re-embedding.

### 12.3 Availability During Migration

Search remains fully usable throughout:

- **Already-migrated items** (new vectors present) search via the old `embedding` vectors until cutover, then the new ones after next offscreen wake-up.
- **Not-yet-migrated items** fall back to FlexSearch-only ranking. Lexical search is untouched by the migration.
- The side panel shows a small progress indicator ("Upgrading search index — 4,231 / 12,805") but does not block saves or queries.

New saves during migration are embedded with the **new** model and written directly to both `embedding` and `embedding_next`, so they participate in both the pre- and post-cutover indexes.

### 12.4 Failure and Rollback

- Any individual reembed failure uses the existing `jobs` retry/backoff. Items that exhaust retries are logged but do not block cutover — they are retried on the next startup and surfaced as `status = 'failed'` with a manual retry affordance.
- If cutover itself fails (transaction abort, OPFS write failure), the state machine stays in `reembedding` and resumes on next startup. The old index is still valid.
- If a shipped model turns out to be regressive, the next extension update can target the previous model version; because old weights are retained for 7 days, this avoids a full re-embed if shipped inside the window.
- A browser or extension crash at any point leaves the state machine recoverable — all state lives in `schema_meta` and `jobs`, both durable.

### 12.5 Dimensionality Changes

A new model with a different embedding dimension (e.g. 512 → 768) requires no special handling beyond the above, because `embedding` is an untyped `BLOB`. The vector index is rebuilt on next offscreen wake-up after cutover, so dimension changes are transparent. Application code reads the dimension from `schema_meta` rather than hardcoding 512.

## 13. Open Questions

- **GPU acceleration for vector search** at the 50k+ scale — CPU dot-product (O(n·d) ≈ 5–15ms @ 10k items) approaches the 150ms p95 budget beyond ~50k items. Revisit once real corpora exist. Planned GPU path: compute shader + lazy re-upload; API unchanged.
- **FlexSearch vs. SQLite FTS5** — FTS5 compiled into the SQLite Wasm build would collapse two indexes into one, at the cost of tokenizer flexibility. Decision deferred until after MVP benchmarks.
- **Offscreen document count** — MV3 currently allows one offscreen document per extension. If future features need concurrent compute (e.g., background re-embedding during active search), we must multiplex within the single document rather than spawning more.
