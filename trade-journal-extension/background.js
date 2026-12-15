// Service worker: makes the toolbar icon open the journal side panel.

function enablePanelOnClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('Trade Journal: setPanelBehavior failed', err));
}

enablePanelOnClick();
chrome.runtime.onInstalled.addListener(enablePanelOnClick);
chrome.runtime.onStartup.addListener(enablePanelOnClick);
