import { defineManifest } from '@crxjs/vite-plugin'
import packageJson from './package.json'

// Hugging Face CDN origins allowlisted for CLIP model weight downloads.
// The CSP enforces that no other network destinations are reachable at runtime.
const HF_ORIGINS = [
  'https://huggingface.co',
  'https://cdn-lfs.huggingface.co',
  'https://cdn-lfs-us-1.huggingface.co',
].join(' ')

export default defineManifest({
  manifest_version: 3,
  name: 'Reverie',
  version: packageJson.version,
  description: 'Frictionless capture and semantic retrieval of web content, entirely on-device.',

  // Cross-origin isolation for all extension pages (offscreen document, panel, options).
  // Required for crossOriginIsolated = true, which enables SharedArrayBuffer and
  // OPFS sync access handles needed by SQLite Wasm (OpfsDb).
  // chrome.offscreen.createDocument() bypasses the service worker fetch event, so
  // headers cannot be injected there — the manifest key is the only reliable mechanism.
  cross_origin_embedder_policy: { value: 'require-corp' },
  cross_origin_opener_policy: { value: 'same-origin' },

  // Required to make chrome.action available in the service worker.
  // Without this key, chrome.action is undefined and onClicked.addListener throws at install time.
  action: {
    default_title: 'Open Reverie',
  },

  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },

  side_panel: {
    default_path: 'src/panel/index.html',
  },

  options_page: 'src/options/index.html',

  content_scripts: [
    {
      // Injected on every page. Sets up a lightweight chrome.runtime.onMessage listener.
      // The service worker sends 'extract.page' / 'extract.highlight' / 'extract.image'
      // to trigger extraction; the content script replies and goes idle.
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],

  permissions: [
    'sidePanel',
    'offscreen',
    'contextMenus',
    'storage',
    'unlimitedStorage',
    'scripting',
    'activeTab',
    'alarms',
  ],

  host_permissions: ['<all_urls>'],

  content_security_policy: {
    // wasm-unsafe-eval is required for SQLite Wasm and Transformers.js (WASM backend).
    extension_pages: [
      "script-src 'self' 'wasm-unsafe-eval'",
      `connect-src 'self' ${HF_ORIGINS} https:`,
      "img-src 'self' data: https:",
      "frame-src 'self' https:",
      "media-src 'self' https:",
      "object-src 'self'",
    ].join('; '),
  },
  commands: {
    'save-page': {
      suggested_key: {
        default: 'Ctrl+Shift+S',
        mac: 'Command+Shift+S',
      },
      description: 'Save current page to Reverie',
    },
    'toggle-panel': {
      suggested_key: {
        default: 'Ctrl+Shift+L',
        mac: 'Command+Shift+L',
      },
      description: 'Open or close the Reverie side panel',
    },
  },
  // COEP/COOP are valid Manifest V3 properties needed for cross-origin isolation;
  // @crxjs/vite-plugin type definitions have not been updated to include them yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any)
