# Reverie Development Plan

Working plan to bring Reverie from empty repo to MVP. Derived from [PRD.md](PRD.md) and [ARCHITECTURE.md](ARCHITECTURE.md). Milestones are ordered by dependency — each one leaves the extension in a loadable, demoable state.

Every milestone has an **Exit criteria** section. If it can't be ticked, the milestone isn't done — don't start the next one.

---

## M0 — Repo and Toolchain

Goal: a loadable-but-empty MV3 extension, CI green.

- [x] `pnpm init`, TypeScript strict mode, ESLint + Prettier.
- [x] Vite + `@crxjs/vite-plugin` with MV3 manifest template.
- [x] Preact + TailwindCSS wired into a placeholder side panel.
- [x] Manifest entries: `service_worker`, `side_panel`, `offscreen` permission, `contextMenus`, `storage`, `unlimitedStorage`, `scripting`, `activeTab`.
- [x] CSP in manifest: `script-src 'self' 'wasm-unsafe-eval'`, `connect-src` allowlist for the pinned Hugging Face mirror only.
- [x] Vitest + Playwright scaffolding. One smoke test loads the extension in a Playwright-driven Chrome profile and asserts the service worker registers.
- [x] GitHub Actions: typecheck, lint, unit, e2e smoke.

**Exit criteria:** `pnpm build` produces a zipped extension; loading it in `chrome://extensions` shows the side panel; CI is green on `main`.

---

## M1 — Messaging Skeleton and MV3 Lifecycle

Goal: every component talks to every other component through the typed envelope, with nothing to say yet.

- [x] Implement the `Envelope<T>` request/response wrapper on both sides, with request correlation IDs, timeout, and `AbortSignal`-style cancellation. ([ARCHITECTURE.md §7](ARCHITECTURE.md#7-messaging-protocol))
- [x] Service worker registers `chrome.runtime.onMessage`, context menus ("Save Image", "Capture Screenshot", "Save Highlight"), and a placeholder `ensureOffscreenDocument()` helper with reason `WORKERS` + `DOM_PARSER`.
- [x] Offscreen document entry point; responds to `ping` and `backend.detect` messages.
- [x] `chrome.runtime.Port` wrapper for streaming progress events (used later by job status and model download).
- [x] Content script loader using `chrome.scripting.executeScript` on demand (not persistent). Echoes a test payload back through the service worker.

**Exit criteria:** from the side panel, a button round-trips a message through service worker → offscreen document and back, with typed payloads and a working 30s timeout.

---

## M2 — Storage Layer

Goal: SQLite Wasm on OPFS, schema migrated, a trivial row round-trips from the side panel.

- [x] Bundle `@sqlite.org/sqlite-wasm` and host it in a dedicated Web Worker using OPFS sync access handles. ([ARCHITECTURE.md §3.1](ARCHITECTURE.md#31-storage-tiers))
- [x] Cross-origin isolation headers verified so `SharedArrayBuffer` and sync access handles are available.
- [x] Migration runner keyed off `schema_meta(key, value)`. Migration `0001_init`:
  - `items`, `tags`, `item_tags` per [PRD.md §Item Schema](PRD.md#item-schema).
  - `jobs` and indexes per [ARCHITECTURE.md §3.2](ARCHITECTURE.md#32-schema).
  - `items.embedding_model_version` column from day one ([ARCHITECTURE.md §12.1](ARCHITECTURE.md#121-schema-support)).
  - `schema_meta` seeded with `current_model_version`.
- [x] Repository layer in the offscreen document exposing `items.insert`, `items.get`, `items.update`, `tags.upsert`, `jobs.enqueue`, `jobs.nextDue`, `jobs.complete`, `jobs.fail`. All write paths use explicit transactions.
- [x] `navigator.storage.persist()` prompt gated behind onboarding.
- [x] IndexedDB helper for thumbnail blobs keyed by `thumbnail_blob_id`.

**Exit criteria:** side panel can create a dummy `items` row through the message bus and read it back; `navigator.storage.estimate()` reported in the settings page; migration is idempotent across reloads.

---

## M3 — Capture Pipeline Phase 1 (Durable Save)

Goal: the user can save an article, image, or highlight and the row is in SQLite before the save is acknowledged. No embedding yet.

- [x] Content script: Readability.js on a cloned document, DOMPurify sanitization, schema.org/JSON-LD/OpenGraph extraction, image `srcset`/`data-src` resolution, selection capture.
- [x] Layered type detector (deterministic → heuristic, CLIP deferred to M5). ([ARCHITECTURE.md §5.3](ARCHITECTURE.md#53-type-detection))
- [x] Image title derivation: alt → filename → page title → timestamp. ([PRD.md §Other Content Types](PRD.md#other-content-types))
- [x] Service worker handler `save.article` / `save.image` / `save.highlight` / `save.video`:
  1. Validates payload.
  2. Persists `items` row with `status = 'pending_embedding'` and a `jobs` row (`kind='embed'`, `next_run_at = now`) in one transaction.
  3. ACKs the save to the user.
- [x] Context menu wiring for images, selections, screenshots (`chrome.tabs.captureVisibleTab`).
- [x] Toolbar icon pulses during capture; side panel receives a `job.status` event and renders a placeholder card with "Indexing…" badge.
- [x] Database clear helper (`Repository.clearAll()`) for testing; debug button in side panel. Will be moved to Options page in M8.

**Exit criteria:** saving an article on a real page produces a durable row, an `Indexing…` card in the side panel, and a pending `jobs` row. Killing the extension mid-save after ACK and reopening still shows the row.

---

## M4 — Side Panel Shell

Goal: a minimally usable UI on top of Phase 1 data.

- [x] Grid view reading from `items` (newest first) with type filter chips and date range.
- [x] Detail view for each type (article uses `cleaned_html` in a sandboxed iframe with `<base target="_blank">` so links open in a new tab; image from `screenshot_data_url` fallback to `source_url`; highlight from `plain_text`).
- [x] Tag add/remove UI updating `item_tags` and `tags_json` in the same transaction.
- [x] Top of Mind pinned strip (pinned flag on `items`, added via migration `0002_pin`).
- [x] Focus Mode plain-text editor with debounced auto-save writing back to `items.plain_text`.
- [x] Job status subscription via `chrome.runtime.Port` so cards transition `Indexing… → Ready` without polling.
- [x] Unit tests for all 7 new M4 Repository methods; e2e tests updated to verify grid view loads and persists across SW suspension.
- [x] YouTube/Vimeo video detail: thumbnail from YouTube CDN (fallback to `og:image`), platform-aware "Watch on …" label, upload date formatted as human-readable string.
- [x] YouTube SPA staleness guard: `og:url` video-ID mismatch used as the sentinel to skip stale JSON-LD and `og:` meta tags on SPA navigation; DOM fallbacks for title, description, channel name, and upload date.
- [x] YouTube description cleanup: targets `yt-attributed-string` (description body only), strips view-count/date `#info` row, trailing hashtag blocks, chapter/timestamp lists, social link lines, and excess blank lines. Falls back to `#description-inner` with known noise sections removed when `yt-attributed-string` is absent.
- [x] Type detector recognises YouTube listing pages (`/hashtag/`, `/@channel`, `/playlist`, `/results`, `/feed`) as non-video; `VideoObject` JSON-LD on listing pages is ignored.

**Exit criteria:** user can save, browse, tag, pin, and read saved items with no ML in the loop. ✅ All exit criteria met.

---

## M5 — ML Runtime and CLIP

Goal: CLIP loaded and encoding in the offscreen document, behind the right backend.

- [x] Integrate Transformers.js with `jinaai/jina-clip-v1` (`CLIPTextModelWithProjection` + `CLIPVisionModelWithProjection` + `AutoTokenizer`). Note: `AutoProcessor` does not support `JinaCLIPImageProcessor`; image preprocessing is manual (resize → center-crop 224×224 → normalize → float32 Tensor). Implemented in `src/offscreen/clip.ts`.
- [x] Backend selection at init: WebGPU (`navigator.gpu.requestAdapter()`) → WASM fallback. Q4 quantization for both backends. ([ARCHITECTURE.md §5.2](ARCHITECTURE.md#52-backend-selection))
- [x] Model download flow: `clip-download` Chrome runtime Port streams `ProgressInfo` events to caller; weights cached via Cache API; CSP-allowlisted origin only.
- [x] Warm-start check: `loadClip()` is idempotent — returns immediately if same model version already loaded.
- [x] `clip.encodeText` and `clip.encodeImage` exposed through the typed message bus (`clip.encodeText`, `clip.encodeImage`, `clip.load`, `clip.status` kinds). Returns `Float32Array`. `TEXT_MAX_LENGTH` read from `schema_meta` via `constants.ts`.
- [x] Inline title editing in `DetailView` for all item types — click title to edit, Enter/blur to save, Escape to cancel. Propagates to grid via `onTitleChange` callback. Reembedding on title change deferred to M6.
- [ ] Settings page surfaces the selected backend and measured cold/warm start. *(deferred to M6 or M9)*

**Exit criteria:** an ad-hoc "embed this text" test call returns a d-dim vector in < 80 ms warm on the reference device; cold start banner works; no network calls outside the allowlisted CDN (asserted by a Puppeteer network audit).

---

## M6 — Phase 2 Indexing and Durable Job Queue

Goal: pending items become searchable, and failures are survivable.

- [ ] Job dispatcher in the service worker: on wake-up, scan `jobs WHERE next_run_at <= now AND attempts < 5`, dispatch in FIFO order with a 30s response timeout.
- [ ] Offscreen job executor: load item, prepare embedding text via title + excerpt strategy ([ARCHITECTURE.md §5.4](ARCHITECTURE.md#54-text-preparation-for-embedding)), compute embedding, update `items.embedding` + `items.embedding_model_version` + `status='indexed'`, delete the `jobs` row — all in one transaction. ([ARCHITECTURE.md §4](ARCHITECTURE.md#4-indexing-pipeline))
- [ ] HNSW via `hnswlib-wasm` with cosine distance, persisted as an OPFS blob, debounced flush (10 s idle or 50 mutations).
- [ ] FlexSearch over `title + plain_text + tags`, persisted to OPFS on the same debounced schedule.
- [ ] Retry with exponential backoff (`2^attempts * 1s`, cap 5 attempts), then `status='failed'` with manual retry UI.
- [ ] Startup recovery: items stuck in `pending_embedding` with no `jobs` row get a fresh job enqueued.
- [ ] Title edits (from M5 inline edit) must enqueue a `reindex` job so the embedding reflects the updated title. `db.items.update` handler in offscreen should detect `title` in the fields diff and enqueue if item is already `indexed`.
- [ ] Crash test: `chrome.runtime.reload()` mid-embed; verify resumption on next wake.
- [ ] *(Optional)* AI description summarisation: run a small quantized text model (e.g. `Qwen2.5-0.5B` or `Phi-3-mini` via Transformers.js) during Phase 2 on descriptions longer than ~500 chars. Store the summary in `metadata_json.description_summary`; display the summary in the detail card, raw description in the full detail view. Runs in the same offscreen worker as CLIP, no additional lifecycle needed.

**Exit criteria:** 100 mixed items save, embed, and land in both indexes; killing the offscreen document mid-embed results in an automatic retry after reload; failed-state card shows a retry button.

---

## M7 — Search

Goal: hybrid ranked search with filters, under the performance budget.

- [ ] Query path in the offscreen document: CLIP text encode → HNSW k=50 + FlexSearch k=50 → pre-fusion filter by `item_type`, date range, tags → RRF (k=60) → fetch rows by id. ([ARCHITECTURE.md §6](ARCHITECTURE.md#6-search-architecture))
- [ ] Side panel: 120 ms debounce, cancellation via request id, streaming result replacement.
- [ ] Visual filters from `metadata_json`: dominant color HSL buckets, zero-shot scene/object labels from a fixed label set, computed at Phase 2 time.
- [ ] Benchmark fixture: 10k synthetic items (mixture of articles, images, highlights). Vitest bench asserts p95 search < 150 ms on the reference runner.

**Exit criteria:** searching "blue living room inspiration" returns plausible image hits; keyword-only queries hit the lexical path; filter toggles are instant; benchmark is green in CI.

---

## M8 — Portability, Backup, and Privacy Assurance

Goal: user trust guarantees are mechanically verifiable.

- [ ] Full DB export as a single SQLite blob; optional AES-GCM encryption with PBKDF2 (≥ 600k iterations) from a user passphrase. Clear labeling of unencrypted exports. ([PRD.md §Backup and Restore Logic](PRD.md#backup-and-restore-logic))
- [ ] JSON export (items + tags array) and Markdown + YAML frontmatter export for text items.
- [ ] Restore flow with dry-run diff before overwrite.
- [ ] "Clear and empty" admin action in Options page with double-confirm; move from M3 debug panel. Uses `Repository.clearAll()` transactional wipe.
- [ ] Network audit test: Playwright fixture exercises save + search, asserts only the allowlisted CDN is contacted. Fails the build on any other outbound request.
- [ ] Storage pressure watcher warns when Reverie exceeds 10% of total disk.

**Exit criteria:** round-trip export → wipe → import leaves the corpus byte-identical (modulo timestamps); network audit passes; encrypted backup cannot be opened without the passphrase.

---

## M9 — Performance, Resource Hygiene, Release Candidate

Goal: shippable MVP.

- [ ] Idle teardown of the offscreen document after 5 min with no jobs or queries; verify warm re-init under 1 s.
- [ ] Frame-budget check on the grid (60 FPS with 1k cards virtualized).
- [ ] CI perf gate: all targets in [ARCHITECTURE.md §11](ARCHITECTURE.md#11-performance-budget).
- [ ] Onboarding: `navigator.storage.persist()`, model download, backend disclosure.
- [ ] Settings page: storage usage, backend, export/import, wipe.
- [ ] Manual QA checklist against the [PRD §Core Product Feature Specifications](PRD.md#core-product-feature-specifications).
- [ ] Chrome Web Store listing draft (permissions justifications, screenshots, privacy policy pointing at local-only processing).

**Exit criteria:** MVP can be dogfooded daily; all performance gates green; store listing ready for internal review.

---

## Cross-Cutting Concerns

These are not milestones; they apply to every milestone and should be checked when PRs land.

- **Context7 for library work.** Before writing Transformers.js, `hnswlib-wasm`, `sqlite-wasm`, `@crxjs/vite-plugin`, FlexSearch, Readability, or DOMPurify code, fetch current docs via Context7 — APIs in this stack move fast.
- **Model upgrade readiness.** Never hardcode embedding dim, model id, or quantization outside `schema_meta` + a single constants module. Keeps [ARCHITECTURE.md §12](ARCHITECTURE.md#12-model-upgrade-procedure) cheap later.
- **Single compute host.** Side panel and content scripts must never import SQLite, HNSW, or Transformers.js. If a PR does, reject it — the offscreen document is the only compute host.
- **Transactional writes.** Any write that touches more than one row or more than one store (SQLite + HNSW + FlexSearch) is wrapped so partial state is impossible on crash.
- **No network surprises.** Every new dependency is audited for runtime fetch() calls. The CSP and the audit test are the enforcement.

---

## Open Questions to Resolve Before M7

Tracked for visibility; answers land in ARCHITECTURE.md when made.

- HNSW vs. IVF-PQ at 50k+ — revisit once M7 benchmarks exist. ([ARCHITECTURE.md §13](ARCHITECTURE.md#13-open-questions))
- FlexSearch vs. SQLite FTS5 — decision gated on M7 benchmark numbers.
- Offscreen document multiplexing strategy if concurrent compute becomes necessary.
- Reference runner spec for CI perf gates (M1 MacBook Air target vs. what GitHub Actions actually provides).
