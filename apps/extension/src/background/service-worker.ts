// Opens the side panel when the toolbar icon is clicked. No other background work is needed:
// all uploads are user-initiated from the side panel.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err: unknown) => {
    console.error("Failed to set side panel behavior", err);
  });
});
