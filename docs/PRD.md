# Technical Product Requirements for Reverie: A Local-First Intelligence Architecture for Private Knowledge Management

Reverie is a local-first browser extension designed for frictionless capture and semantic retrieval of digital assets—built on the principle of "Keep everything, sort nothing." By leveraging WebGPU for on-device AI and the Origin Private File System (OPFS) for high-performance privacy, Reverie provides a secure "digital brain" that operates entirely within the user's browser. This document outlines the architectural and functional specifications for the Reverie system.

## Architectural Foundations and Local-First Principles

The architecture of Reverie is predicated on the "Offline-First" paradigm, where connectivity is treated as an optional enhancement rather than a structural dependency. Traditional web applications often prioritize server-side processing to maintain model consistency and control operational costs, but this introduces latency and privacy risks that are unacceptable for a personal knowledge repository.[[3]](#ref3), [[4]](#ref4) Shifting computation to the edge—specifically the user's browser—eliminates server infrastructure costs and ensures that sensitive data, including private notes and medical or financial documents, never traverses the network.[[4]](#ref4), [[5]](#ref5)

### Manifest V3 and Background Lifecycle Management

The implementation within the Google Chrome ecosystem must adhere to Manifest V3 (MV3) requirements. MV3 replaces persistent background pages with ephemeral service workers that are automatically terminated by the browser after brief periods of inactivity.[[1]](#ref1), [[2]](#ref2) This lifecycle poses a challenge for local AI processing, which often requires significant time for model loading, tensor initialization, and inference.[[5]](#ref5), [[6]](#ref6) To maintain stability during these long-running tasks, the system utilizes offscreen documents—hidden HTML pages that provide a persistent environment and access to DOM APIs not available in service workers.[[1]](#ref1)

The orchestration layer must manage the transition of tasks between the service worker and the offscreen document. When a user saves an article or an image, the service worker captures the initial intent and enqueues a processing task. If an inference task is required, the service worker spawns an offscreen document, passing the data via the `chrome.runtime.sendMessage` API.[[1]](#ref1)

| Extension Component | Role in Reverie Architecture | Persistence Level |
| :--- | :--- | :--- |
| **Service Worker** | Event handling, API routing, and task dispatching | Ephemeral (Terminates on idle) |
| **Offscreen Document** | Local AI inference (Embeddings), DOM parsing | Persistent (Task-based lifetime) |
| **Side Panel** | Main user interface, search, and navigation | Persistent (While panel is open) |
| **Content Scripts** | Page scraping, right-click menus, and DOM manipulation | Page-bound (Lifetime of the tab) |

The offscreen document acts as the dedicated compute engine for the extension. It is initialized with a specific Reason (e.g., `WORKERS` or `DOM_PARSER`) and a justification for the Chrome review team.[[1]](#ref1) This architectural isolation ensures that heavy AI workloads do not degrade the performance of the user's active browsing sessions.

### Local Persistence and High-Performance Storage

The "Browser-Bound" requirement of the MVP mandates that all user data lives exclusively within the browser instance. While traditional extensions often rely on `chrome.storage.local`, its capacity is limited (defaulting to 10 MB, extensible with `unlimitedStorage`) and its performance is insufficient for complex knowledge bases.[[7]](#ref7), [[8]](#ref8) For Reverie, a multi-tier storage strategy is required to balance capacity, query power, and speed.

For structured metadata and high-dimensional vector embeddings, the system implements a Virtual File System (VFS) utilizing SQLite compiled to WebAssembly (Wasm) and backed by the Origin Private File System (OPFS).[[6]](#ref6), [[9]](#ref9), [[10]](#ref10) OPFS provides a private, hidden file system with synchronous access handles in WebWorkers, offering performance near native disk speeds.[[6]](#ref6), [[9]](#ref9)

| Storage Technology | Capacity in Chromium | Primary Use Case in Reverie |
| :--- | :--- | :--- |
| **OPFS + SQLite Wasm** | Shares origin quota (~60% of total disk, Chromium) | Metadata, relational data, vector blobs |
| **OPFS (Filesystem)** | Shares origin quota | Persisted FlexSearch + ANN index blobs, binary assets |
| **IndexedDB** | Shares origin quota | Image/video thumbnails, temporary processing buffers |
| **Web Cache API** | Shares origin quota | Pre-trained model weights (Transformers.js) |

All four APIs draw from the same per-origin quota, which in Chromium is capped at roughly 60% of total disk.[[11]](#ref11), [[12]](#ref12) Budgeting across tiers is therefore a single pool, not four independent ones.

The system must request persistent storage status via `navigator.storage.persist()` to ensure the browser does not evict data under storage pressure.[[9]](#ref9), [[11]](#ref11) In Chromium, an origin can typically store up to 60% of total disk space, providing gigabytes of capacity for a comprehensive digital brain.[[11]](#ref11), [[12]](#ref12)

## Machine Learning and Local Intelligence

The intelligence layer of Reverie is powered by the Transformers.js library, which enables state-of-the-art machine learning models to run directly in the browser via the ONNX Runtime.[[4]](#ref4), [[13]](#ref13) To achieve near-native performance, the system leverages WebGPU, which provides direct access to the Graphics Processing Unit (GPU) for matrix multiplication and other parallel compute tasks.[[3]](#ref3), [[5]](#ref5)

### Hardware Acceleration and Backend Fallbacks

WebGPU typically delivers a 3–10x speedup over WASM backends for transformer embedding models, with larger gains on discrete GPUs.[[4]](#ref4) The system must remain functional on devices without WebGPU support.

The inference pipeline follows a detection-and-fallback logic:
1.  **WebGPU (Primary):** GPU shader pipelines for CLIP text/image encoding (target: 30–80ms per snippet, warm).[[3]](#ref3), [[5]](#ref5)
2.  **WASM with SIMD + Threads (Fallback):** Multi-threaded CPU execution via SharedArrayBuffer; typically 3–5x slower than WebGPU.[[3]](#ref3)
3.  **WASM (Legacy Fallback):** Single-threaded CPU execution for maximum compatibility.[[3]](#ref3)

Model weights are quantized to Q4 by default across all backends, balancing memory footprint against accuracy. FP32 is available on WebGPU for maximum accuracy at higher memory cost.[[4]](#ref4), [[5]](#ref5) This is critical for browser environments where the total memory allocated to a single tab or offscreen document is finite.

### Auto-Categorization and Multi-Modal Understanding

The philosophy of "Sort nothing" is realized through automated content analysis. When a user saves an item, the system determines its type via a layered strategy: deterministic signals first (schema.org/JSON-LD, OpenGraph, microdata), then heuristic DOM inspection, and finally CLIP-based zero-shot classification as a tiebreaker. CLIP alone is insufficient for structured extraction — it provides semantic embeddings, not field-level parsing.
*   **Article Categorization:** Long-form text detected via Readability.js score; main content extracted with Readability.[[14]](#ref14), [[15]](#ref15)
*   **Product Recognition:** Parsed from schema.org `Product` JSON-LD when available; falls back to heuristic detection of price/brand DOM patterns.
*   **Recipe Extraction:** Parsed from schema.org `Recipe` JSON-LD (ingredients, instructions, yield); no reliable fallback if absent.
*   **Quote Detection:** Identified from user text selection at capture time, not inferred post-hoc.

For visual assets, the CLIP model's shared text-image embedding space enables direct natural language image search without manual tagging. This allows users to search for images using descriptive queries (e.g., "blue living room inspiration") by comparing the query embedding against stored image vectors.[[17]](#ref17), [[18]](#ref18)


## Core Product Feature Specifications

### Single-Click Saving and Content Ingestion

The ingestion process must be frictionless, supporting a wide range of content types through a unified capture mechanism.

#### Articles and Clutter-Free Reading
When an article is saved, the extension utilizes the Mozilla Readability library to extract the main content. This process removes navigation bars, advertisements, pop-ups, and social tracking scripts.[[14]](#ref14), [[22]](#ref22)
*   **Sanitization:** The HTML is cleaned using a sanitizer like DOMPurify to prevent script injection.[[14]](#ref14), [[23]](#ref23)
*   **Distraction-Free Mode:** The viewing UI presents the article in a minimalist layout, optimized for typography and reading comfort.[[17]](#ref17), [[24]](#ref24)

#### Videos and Metadata Extraction
Instead of downloading bandwidth-heavy video files, Reverie stores high-quality metadata and a visual link.
*   **Metadata Capture:** The title, channel name, description, and tags are extracted from the source page.
*   **Visual Recall:** The extension captures a local thumbnail or a short frame-based summary to provide visual context in the search grid.[[17]](#ref17), [[25]](#ref25)
*   **Embedded Playback:** The UI allows for the video to be embedded in a modal window, pulling the source link for playback without the clutter of the original host site.[[17]](#ref17)

#### Other Content Types
Reverie handles a diverse range of data through specialized extraction logic:
*   **Images:** Right-click context menu options to "Save Image" or "Capture Screenshot." Titles are derived in order of preference: alt text → filename (for downloads) → page title → timestamp placeholder. A local thumbnail is generated and stored in IndexedDB.
*   **Text Highlights:** Saving specific quotes or data points with automatic attribution to the source URL.
*   **Products/Recipes:** Automatic identification of schema.org metadata to extract prices, ingredients, and structured data.[[24]](#ref24)

### User Tagging

Users can add or remove freeform tags on any saved item at any time — at capture, from the grid, or in the detail view. Tags are stored in SQLite and included in the FlexSearch corpus, so a tag name surfaces all matching items in both keyword and hybrid search results. They compose with type and date filters using AND logic and are included in all export formats (YAML frontmatter for Markdown, string array for JSON).

### Item Schema

The core data model for all saved content is defined in SQLite:

```sql
CREATE TABLE items (
    id                  INTEGER PRIMARY KEY,
    title               TEXT NOT NULL,
    item_type           TEXT NOT NULL CHECK(item_type IN ('article', 'image', 'video', 'product', 'recipe', 'highlight')),
    status              TEXT NOT NULL DEFAULT 'pending_embedding' CHECK(status IN ('pending_embedding', 'indexed', 'failed')),
    source_url          TEXT,
    raw_html            TEXT,
    cleaned_html        TEXT,
    plain_text          TEXT,
    embedding           BLOB NOT NULL,  -- 512-dim vector from CLIP
    metadata_json       TEXT,            -- schema.org fields, extraction results
    tags_json           TEXT,            -- JSON array of tag names, e.g. ["cooking", "inspiration"]
    thumbnail_blob_id   TEXT,            -- IndexedDB key for image/video thumbnail
    created_at          INTEGER NOT NULL,  -- Unix timestamp (ms)
    updated_at          INTEGER NOT NULL,
    retry_count         INTEGER DEFAULT 0  -- Phase 2 embedding retry counter
);

CREATE TABLE tags (
    id      INTEGER PRIMARY KEY,
    name    TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE item_tags (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    tag_id  INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, tag_id)
);
```

| Column | Type | Purpose |
| :--- | :--- | :--- |
| `id` | INTEGER | Unique item identifier, auto-increment |
| `title` | TEXT | Display name; derived from metadata or content as fallback |
| `item_type` | TEXT | Content category; determines extraction logic and UI template |
| `status` | TEXT | Pipeline state; 'pending_embedding' items are incomplete, 'failed' items can be manually retried |
| `source_url` | TEXT | Origin URL; null for screenshots/highlights created locally |
| `raw_html` | TEXT | Original HTML from page scrape (for articles); null for images/videos |
| `cleaned_html` | TEXT | After Readability.js + DOMPurify; used for the distraction-free view |
| `plain_text` | TEXT | Extracted text content; indexed by FlexSearch alongside title |
| `embedding` | BLOB | 512-dim vector from CLIP; enables cosine similarity search |
| `metadata_json` | TEXT | Structured data: schema.org extractions (price, ingredients, yield), dominant colors, extracted entities, video duration, etc. |
| `tags_json` | TEXT | JSON array of tag names; kept in sync with `item_tags` table on tag add/remove; avoids JOIN for item retrieval |
| `thumbnail_blob_id` | TEXT | Key to IndexedDB blob for image/video thumbnails; reduces SQLite size |
| `created_at` | INTEGER | Millisecond timestamp; used for date filtering |
| `updated_at` | INTEGER | Last modification; updated when tags are added/removed or item is edited |
| `retry_count` | INTEGER | Incremented on Phase 2 failures; capped at 5; failed items shown in UI with retry button |

### Indexing Pipeline and Visual Status

Single-item saves follow a **durable two-phase indexing pipeline**. Phase 1 (capture + persist raw content) must complete before the save is acknowledged to the user — the item is never lost. Phase 2 (embed + index) runs asynchronously and can be retried without user involvement. The UI surfaces progress so the user knows when an item is fully searchable, but the item is safely stored from the moment Phase 1 completes.

**Pipeline stages (in order):**

1.  **Capture** — Content script extracts raw content (HTML, image URL, highlighted text).
2.  **Parse & Clean** — Readability.js strips clutter; DOMPurify sanitizes HTML.
3.  **Persist (Phase 1)** — Raw + cleaned content and metadata are written to SQLite/OPFS in a single transaction and marked `status = pending_embedding`. Save is acknowledged to the user at this point.
4.  **Embed (Phase 2)** — A durable job queue (persisted in SQLite) dispatches the item to the offscreen document; CLIP generates the embedding via WebGPU.
5.  **Index** — Embedding is written to the ANN index; row is updated to `status = indexed`. The card transitions from "Indexing…" to "Ready."

**Visual Status Indicators:**

| Stage | UI Feedback |
| :--- | :--- |
| Capturing | Pulsing icon on the extension toolbar button |
| Embedding (CLIP inference) | Inline progress indicator with label "Indexing…" |
| Persisting | Brief spinner on the newly added card |
| Complete | Card snaps into the grid with a subtle fade-in animation |
| Error | Card renders with a warning badge; user can retry or discard |

**Failure handling.** Because Phase 1 is durable, any failure in Phase 2 is recoverable. If the offscreen document is terminated mid-inference (memory pressure, browser shutdown, MV3 service worker recycling), the service worker detects the failure via a message-response timeout (default 30s) and re-enqueues the job with exponential backoff (max 5 attempts). On extension startup, the service worker scans for rows with `status = pending_embedding` and resumes work. Items that exhaust retries are surfaced in the UI with a manual retry affordance. SQLite transactions are used to ensure index and metadata updates in Phase 2 commit atomically — no partial index state.

### Associative and Multi-Modal Search

The search experience is designed to replicate the associative nature of human memory. Traditional keyword search is supplemented by semantic vector retrieval and visual attribute filtering.

#### Semantic Vector Search
All saved items are transformed into high-dimensional vector embeddings using a CLIP model with `Transformers.js`.[[4]](#ref4), [[26]](#ref26) These vectors capture the "meaning" of the content by mapping text and images into a shared embedding space.
*   **Retrieval Mechanism:** Queries are embedded into the same space and ranked by cosine similarity:
    $$similarity = cos(\theta) = \frac{A \cdot B}{\|A\| \|B\|}$$
*   **ANN Index:** Brute-force cosine over a growing corpus does not meet the <100ms target beyond a few thousand items. Reverie uses an approximate nearest neighbor index (HNSW via `hnswlib-wasm` or equivalent) with cosine similarity as the distance metric, persisted as a serialized blob in OPFS and rebuilt incrementally as items are added.
*   **Rank Fusion:** A hybrid search engine in the **Offscreen Document** merges ANN vector results with lexical results from **FlexSearch** using Reciprocal Rank Fusion.
    *   **Persistence:** Both the HNSW and FlexSearch indexes are serialized to OPFS on a debounced schedule to avoid expensive cold-start rebuilds.
    *   **Responsiveness:** The Side Panel performs no ranking work itself; it posts queries to the offscreen document and receives ranked IDs via `chrome.runtime` messaging. This keeps the UI thread free for 60 FPS rendering.[[27]](#ref27), [[28]](#ref28)

#### Visual and Contextual Filters
The AI identifies and indexes visual attributes to allow for advanced discovery:
*   **Color Search:** Dominant colors are extracted from images and products. Users can search for "red chairs" or "teal inspiration".[[18]](#ref18), [[25]](#ref25)
*   **Object and Scene Search:** Objects (e.g., "mountain," "laptop") and scenes identified via zero-shot CLIP classification are indexed as searchable metadata.[[17]](#ref17), [[18]](#ref18)
*   **Date and Type:** Fluid filtering by content type (e.g., "show me all recipes from last month").[[17]](#ref17)

### Workspace: Top of Mind and Focus Mode

The UI includes two specialized environments for active cognitive tasks.

#### Top of Mind
A pinned priority space located at the top of the extension's grid or side panel.
*   **Immediate Recall:** Items marked as "Top of Mind" are always visible when the extension is opened, serving as a persistent cognitive buffer for active to-dos or immediate inspiration.[[29]](#ref29), [[30]](#ref30)
*   **Dynamic Shifting:** Users can easily drag items into or out of this space as their focus changes.[[30]](#ref30)

#### Focus Mode
A dedicated environment for writing and deep thinking.
*   **Distraction-Free Editor:** A clean, full-screen interface with minimal UI elements.[[17]](#ref17), [[24]](#ref24)
*   **Rich Text Support:** Support for Markdown-based editing, allowing users to expand on quick notes or write longer drafts.
*   **Contextual Assistance:** Quick access to the "digital brain" to pull in references or saved snippets without leaving the writing environment.[[31]](#ref31)

## Data Portability and Export Specifications

To maintain user trust, the system must ensure that data is not trapped within the browser instance. Portable formats and robust backup routines are essential.

### Backup and Restore Logic
The extension provides a manual and scheduled backup system.
*   **Full Database Backup:** Users can export the entire SQLite/OPFS database as a single blob. Encryption is optional and opt-in: when enabled, the user supplies a passphrase which is stretched via PBKDF2 (≥ 600k iterations) to derive an AES-GCM key. The passphrase is never persisted; losing it means losing the backup. Unencrypted exports are clearly labeled as such in the UI.[[10]](#ref10), [[32]](#ref32)
*   **Standardized JSON Export:** A portable JSON format using standard schemas for bookmarks and notes, ensuring interoperability with other personal knowledge management (PKM) tools.[[33]](#ref33), [[34]](#ref34)
*   **Clear and Empty:** A high-level administrative function to securely wipe all local storage and reset the extension state.

### Export Format Standards
For long-term archival, text-based items are exported as Markdown files with YAML frontmatter containing metadata such as source URL, saved date, categories, and AI-generated tags.[[35]](#ref35), [[36]](#ref36) This format ensures that even if the extension is uninstalled, the user's research remains accessible in any standard text editor.

## Non-Functional Requirements and Performance Targets

### Performance Benchmarks
A frictionless experience requires that AI processing does not interfere with the user's primary browsing activity.

| Performance Metric | Target Threshold | Implementation Detail |
| :--- | :--- | :--- |
| **Search Retrieval (p95)** | < 150ms for corpora up to 50k items | HNSW ANN index + RRF fusion in offscreen document [[5]](#ref5), [[26]](#ref26) |
| **Embedding Generation (warm, p50)** | < 80ms per text snippet; < 150ms per image | CLIP inference (`swapniel99/jina-clip-v1`); FP16 on WebGPU (primary), Q4 on WASM (fallback) [[4]](#ref4), [[26]](#ref26) |
| **Model Warm Start** | < 1s | Model weights cached in Cache API; shaders cached by browser [[5]](#ref5) |
| **Model Cold Start (first run)** | < 30s on broadband | One-time ~150MB CLIP download; progress shown in onboarding |
| **UI Responsiveness** | < 16ms frame budget (60 FPS) | All inference and ranking offloaded to offscreen document [[3]](#ref3) |

Targets are measured on a reference device (M1 MacBook Air, Chrome stable) with a 10k-item corpus unless noted. Regressions are gated by a benchmark run in CI against fixture data.

### Privacy and Security
All processing is local. The system must verify that no search queries or page contents are transmitted over the network.[[27]](#ref27), [[28]](#ref28)
*   **Network Isolation:** Use of Content Security Policy (CSP) to block all outbound requests except for authorized model weight downloads from trusted CDNs (e.g., Hugging Face).[[2]](#ref2), [[37]](#ref37)
*   **Data Encryption:** Sensitive metadata and backup files are encrypted using the AES-GCM algorithm with user-managed keys.[[28]](#ref28)

### Resource Consumption
The extension must minimize its footprint to avoid draining battery on mobile devices (e.g., Chromebooks).
*   **Idle Mode:** AI models are de-initialized and RAM is reclaimed when the extension has been inactive for more than 5 minutes.[[27]](#ref27), [[28]](#ref28)
*   **Storage Pruning:** Users are notified when local storage exceeds 10% of total disk space, with options to prune old items or clear model caches.[[38]](#ref38)

## Future Roadmap: Post-MVP Extensibility

The MVP architecture is designed with extensibility to support sophisticated knowledge management features in future releases.

### Smart Spaces and Automatic Clustering
Future versions will implement unsupervised clustering (e.g., K-means or DBSCAN) on the vector embeddings to automatically group related items into "Smart Spaces" without user-defined tags.[[24]](#ref24), [[39]](#ref39) This allows for the discovery of "themes" in the user's research that they may not have consciously identified.

### Bidirectional Linking and Knowledge Graphs
The relational SQLite backend will be expanded to support bidirectional links, creating a network of interconnected notes.
*   **RDF Knowledge Graph:** Extracting named entities (people, organizations) and storing them in a Resource Description Framework (RDF) format to allow for complex relationship queries.[[36]](#ref36)
*   **Graph Visualization:** A visual map of the user's digital brain, showing the clusters and connections between ideas.[[29]](#ref29), [[36]](#ref36)

### Serendipity and Spaced Repetition
A "Serendipity Engine" will periodically surface old, forgotten items.
*   **Relevance Decay:** Identifying items that haven't been accessed in months.
*   **Retention Prompts:** Encouraging the user to either "Keep and Review" or "Delete" items, preventing information hoarding and maintaining the quality of the digital brain.[[29]](#ref29), [[38]](#ref38)

### Multi-Device Synchronization
While the MVP is browser-bound, the storage layer is architected for future cloud sync.
*   **CRDT Integration:** Using Conflict-free Replicated Data Types (CRDTs) to handle the merging of data between different browser instances or mobile apps without requiring a central authority or risking data loss.[[38]](#ref38), [[40]](#ref40)
*   **End-to-End Encryption (E2EE):** Synchronizing the private database via cloud storage providers (e.g., iCloud, Google Drive) where only the user possesses the decryption keys.

## Success Metrics and Engagement KPIs

The effectiveness of Reverie as a digital brain is measured by its integration into the user's daily habit and the efficiency of its retrieval model.

| Success Metric | Definition | Critical Threshold |
| :--- | :--- | :--- |
| **Activation Rate** | % of users who save at least 5 items in the first 24 hours | > 40% (Indicates frictionless onboarding) [[41]](#ref41), [[42]](#ref42) |
| **Search Success Rate** | % of searches that result in an item interaction (click/read) | > 70% (Reflects semantic accuracy) [[43]](#ref43) |
| **Capture Velocity** | Average number of items saved per week per user | > 15 (Indicates trust in the system) |
| **Stickiness Ratio** | Daily Active Users (DAU) / Monthly Active Users (MAU) | > 20% (High engagement) [[42]](#ref42), [[44]](#ref44) |
| **Customer Effort Score** | User-rated ease of finding a specific item (1-7 scale) | < 2.0 (Low effort) [[41]](#ref41) |

By focusing on these metrics, the Reverie team can iteratively refine the AI models and UI interactions to ensure the product fulfills its vision as a seamless extension of human memory.

---

### References

1.  <a id="ref1"></a> How to Create Offscreen Documents in Chrome Extensions: A ..., https://dev.to/notearthian/how-to-create-offscreen-documents-in-chrome-extensions-a-complete-guide-3ke2
2.  <a id="ref2"></a> Chrome Extension Development: Languages and Technologies Guide | Right Tail Blog, https://www.righttail.co/blog/chrome-extension-development-guide-languages-technologies
3.  <a id="ref3"></a> Run AI Models in the Browser with WebGPU & WASM - Mad Devs, https://maddevs.io/writeups/running-ai-models-locally-in-the-browser/
4.  <a id="ref4"></a> Transformers.js: Make the User's Laptop Pay for Compute | by Aparna Pradhan - Medium, https://medium.com/@ap3617180/transformers-js-make-the-users-laptop-pay-for-compute-80492a56ecfb
5.  <a id="ref5"></a> How To Add Real-Time AI Reasoning to Your JS Apps with WebGPU - DEV Community, https://dev.to/eira-wexford/how-to-add-real-time-ai-reasoning-to-your-js-apps-with-webgpu-5c49
6.  <a id="ref6"></a> SQLite Wasm in the browser backed by the Origin Private File System | Blog, https://developer.chrome.com/blog/sqlite-wasm-in-the-browser-backed-by-the-origin-private-file-system
7.  <a id="ref7"></a> chrome.storage | API - Chrome for Developers, https://developer.chrome.com/docs/extensions/reference/api/storage
8.  <a id="ref8"></a> chrome.storage | Reference - Chrome for Developers, https://developer.chrome.com/docs/extensions/reference/storage
9.  <a id="ref9"></a> Browser Storage Comparison: sql.js vs IndexedDB vs localStorage - GitHub Pages, https://recca0120.github.io/en/2026/03/06/browser-storage-comparison/
10. <a id="ref10"></a> The Current State Of SQLite Persistence On The Web: November 2025 Update - PowerSync, https://www.powersync.com/blog/sqlite-persistence-on-the-web
11. <a id="ref11"></a> Storage quotas and eviction criteria - Web APIs - MDN Web Docs, https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
12. <a id="ref12"></a> IndexedDB Max Storage Size Limit - Detailed Best Practices | RxDB - JavaScript Database, https://rxdb.info/articles/indexeddb-max-storage-limit.html
13. <a id="ref13"></a> Running AI models in the browser with Transformers.js - Worldline Engineering Blog, https://blog.worldline.tech/2026/01/13/transformersjs-intro.html
14. <a id="ref14"></a> Extracting article or blogpost content with Mozilla Readability | WebcrawlerAPI Blog, https://webcrawlerapi.com/blog/how-to-extract-article-or-blogpost-content-in-js-using-readabilityjs
15. <a id="ref15"></a> [1811.03661] SpeedReader: Reader Mode Made Fast and Private - ar5iv - arXiv, https://ar5iv.labs.arxiv.org/html/1811.03661

17. <a id="ref17"></a> Strategic research into digital extension of human memory and associative cognition.
18. <a id="ref18"></a> Building associative retrieval systems for personal knowledge management.

22. <a id="ref22"></a> GitHub - mozilla/readability: A standalone version of the readability lib, https://github.com/mozilla/readability
23. <a id="ref23"></a> Extracting web page content using Readability.js and shot-scraper | Simon Willison's TILs, https://til.simonwillison.net/shot-scraper/readability
24. <a id="ref24"></a> Research on digital cognitive extensions and frictionless capture.
25. <a id="ref25"></a> Case study: How designers utilize AI-enhanced visual retrieval tools.
26. <a id="ref26"></a> Browser-based vector search: fast, private, and no backend required | Nearform, https://nearform.com/digital-community/browser-based-vector-search-fast-private-and-no-backend-required/
27. <a id="ref27"></a> I made a local extension to search history by meaning using embeddings. No keywords needed. (Transformers.js + WASM) - Reddit, https://www.reddit.com/r/SideProject/comments/1qxynt6/i_made_a_local_extension_to_search_history_by/
28. <a id="ref28"></a> I made a local extension to search history by meaning using embeddings. No keywords needed. (Transformers.js + WASM) : r/chrome_extensions - Reddit, https://www.reddit.com/r/chrome_extensions/comments/1qx2jti/i_made_a_local_extension_to_search_history_by/
29. <a id="ref29"></a> Personal knowledge management guide - Tango.ai, https://www.tango.ai/blog/personal-knowledge-management
30. <a id="ref30"></a> Case Study: Upper App. UI Design for To-Do List - Tubik Blog, https://blog.tubikstudio.com/case-study-upper-app-ui-design-for-to-do-list/
31. <a id="ref31"></a> AI Task Management App UI UX Design for Productivity - Dribbble, https://dribbble.com/shots/21955161-AI-Task-Management-App-UI-AI-Productivity-App-UI-UX-Design
32. <a id="ref32"></a> From Web SQL to SQLite Wasm: the database migration guide | Blog, https://developer.chrome.com/blog/from-web-sql-to-sqlite-wasm
33. <a id="ref33"></a> Standard JSON Schema, https://standardschema.dev/json-schema
34. <a id="ref34"></a> Categorization Export JSON format - Sama Knowledge Base, https://docs.sama.com/external-nlp-json-format2
35. <a id="ref35"></a> Mastering Personal Knowledge Management with Obsidian and AI - Eric Ma, https://ericmjl.github.io/blog/2026/3/6/mastering-personal-knowledge-management-with-obsidian-and-ai/
36. <a id="ref36"></a> Building a Smart Personal Knowledge Management System with RAG and Knowledge Graphs | by Nima Mz Azari | Medium, https://medium.com/@nima.mz.azari/building-a-smart-personal-knowledge-management-system-with-rag-and-knowledge-graphs-cb9e94b7e42d
37. <a id="ref37"></a> Best Practices | Chrome Extensions, https://developer.chrome.com/docs/webstore/best-practices
38. <a id="ref38"></a> Offline-first frontend apps in 2025: IndexedDB and SQLite in the browser and beyond, https://blog.logrocket.com/offline-first-frontend-apps-2025-indexeddb-sqlite/
39. <a id="ref39"></a> Local JavaScript Vector Database that works offline - RxDB, https://rxdb.info/articles/javascript-vector-database.html
40. <a id="ref40"></a> Offline-First App Development Guide for Frontend & SaaS Teams | Medium, https://medium.com/@hashbyt/the-ultimate-guide-to-offline-first-app-development-cfa7e9c36a52
41. <a id="ref41"></a> 9 Metrics & KPIs for Customer Engagement | Twilio, https://www.twilio.com/en-us/resource-center/customer-engagement-measure
42. <a id="ref42"></a> User Retention Metrics - Top 6 KPIs to Track and Improve - UXCam, https://uxcam.com/blog/user-retention-metrics/
43. <a id="ref43"></a> The Complete Guide to User Engagement Metrics | Gainsight Software, https://www.gainsight.com/essential-guide/product-management-metrics/user-engagement-metrics/
44. <a id="ref44"></a> User retention metrics: 10 KPIs to track and improve in 2026 - Monday.com, https://monday.com/blog/crm-and-sales/user-retention-metrics/
