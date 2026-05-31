// Save status to storage so popup can poll it

chrome.runtime.onMessage.addListener((msg) => {

  // ── ChatGPT Automation ──────────────────────────────────────────────────
  if (msg.type === 'AUTOMATION_STATUS') {
    const { type, ...statusData } = msg;

    if (statusData.status === 'scene_done') {
      chrome.storage.local.get(['automationResults', 'automationStatus']).then(data => {
        const results = data.automationResults || [];
        results.push({ scene: statusData.scene, output: statusData.output });
        // Safety: never overwrite a terminal status (all_done/error) with scene_done
        const currentStatus = data.automationStatus?.status;
        if (currentStatus === 'all_done' || currentStatus === 'error') {
          chrome.storage.local.set({ automationResults: results });
        } else {
          chrome.storage.local.set({ automationResults: results, automationStatus: statusData });
        }
      });
      return;
    }

    const update = { automationStatus: statusData };
    if (statusData.status === 'all_done' || statusData.status === 'error') {
      update.automationRunning = false;
    }
    chrome.storage.local.set(update);
  }

  // ── Google Flow Automation ──────────────────────────────────────────────
  if (msg.type === 'FLOW_STATUS') {
    const { type, ...statusData } = msg;
    const update = { flowStatus: statusData };
    if (statusData.status === 'all_done' || statusData.status === 'error' || statusData.status === 'stopped') {
      update.flowRunning = false;
    }
    chrome.storage.local.set(update);
  }
});
