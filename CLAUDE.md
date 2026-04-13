# Reverie

A local-first Manifest V3 Chrome extension for frictionless capture and semantic retrieval of web content. All processing, storage, and ML inference happen entirely on-device — no user data leaves the browser.

## Project Docs

- `docs/PRD.md` — product requirements, data schema, performance targets, KPIs
- `docs/ARCHITECTURE.md` — component design, storage tiers, indexing pipeline, search, messaging protocol, model upgrade procedure
- `docs/PLAN.md` — milestone-based development plan (M0–M9), each with exit criteria

## Tech Stack

| Layer | Choice |
| :--- | :--- |
| Bundler | Vite + `@crxjs/vite-plugin` |
| Language | TypeScript strict mode |
| UI | Preact + TailwindCSS (side panel + options page) |
| Storage | SQLite Wasm (`@sqlite.org/sqlite-wasm`) over OPFS, IndexedDB for thumbnails, Cache API for model weights |
| ML | Transformers.js — CLIP ViT-B/32, WebGPU-first with WASM/SIMD fallback |
| Vector index | `hnswlib-wasm` (HNSW, cosine distance), persisted to OPFS |
| Full-text search | FlexSearch, persisted to OPFS |
| Tests | Vitest (unit), Playwright (e2e with real Chrome profile) |

## Architecture Constraints — Non-Negotiable

These rules apply to every PR. Violating them breaks the architecture.

1. **Single compute host.** The offscreen document is the only component that may import SQLite Wasm, HNSW, FlexSearch, or Transformers.js. The side panel and content scripts must never touch these directly.

2. **Transactional writes.** Any write that spans more than one row or store (SQLite + HNSW + FlexSearch) must be wrapped so partial state is impossible on crash.

3. **No network surprises.** The CSP allows only the pinned Hugging Face mirror. Every new dependency must be audited for runtime `fetch()` calls. The Playwright network audit test is the enforcement gate — it fails the build on unexpected outbound requests.

4. **Never hardcode model constants.** Embedding dimension, model ID, and quantization are read from `schema_meta` and a single constants module — never hardcoded elsewhere. This keeps the model upgrade path (ARCHITECTURE.md §12) cheap.

5. **60 FPS side panel.** The side panel thread must never block on inference or ranking. All heavy work goes to the offscreen document via `chrome.runtime.sendMessage`.

6. **Durable two-phase pipeline.** Phase 1 (capture + persist) must complete and ACK before Phase 2 (embed + index) starts. No save is ever lost. See ARCHITECTURE.md §4.

## Messaging Protocol

All inter-component communication uses a typed envelope:

```ts
type Envelope<T = unknown> = {
  id: string;   // request correlation id
  kind: string; // e.g. 'save.article', 'search.query', 'job.status'
  payload: T;
};
```

Streaming events (job progress, model download) use `chrome.runtime.Port`.

## Library Docs

**Always use Context7 before writing code that touches:** Transformers.js, `hnswlib-wasm`, `@sqlite.org/sqlite-wasm`, `@crxjs/vite-plugin`, FlexSearch, `@mozilla/readability`, or DOMPurify. APIs in this stack move fast and training data may be stale.

## Development Order

See `docs/PLAN.md` for the full milestone breakdown. Milestones are ordered by dependency:

```
M0 Toolchain → M1 Messaging → M2 Storage → M3 Capture (Phase 1) →
M4 Side Panel Shell → M5 ML Runtime → M6 Phase 2 Indexing →
M7 Search → M8 Portability → M9 Release Candidate
```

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
