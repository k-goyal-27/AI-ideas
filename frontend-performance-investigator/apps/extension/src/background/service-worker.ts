// Opens the side panel when the toolbar icon is clicked. No other background work is needed:
// uploads and recordings are user-initiated from the side panel, which drives chrome.debugger itself.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err: unknown) => {
    console.error("Failed to set side panel behavior", err);
  });
});
