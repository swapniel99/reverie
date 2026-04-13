// Service worker: event routing, job queue orchestration, MV3 wake-up recovery.
// Implemented progressively across M1–M6.

chrome.runtime.onInstalled.addListener(() => {
  console.log('[Reverie] Extension installed.')
})

// Open the side panel when the toolbar icon is clicked.
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) {
    chrome.sidePanel.open({ tabId: tab.id })
  }
})
