// ISOLATED WORLD — handles chrome.runtime messaging & automation flow

// Guard: prevent double-execution (manifest + programmatic injection both run this)
if (window.__hpaBridgeLoaded) {
  // Already registered — do nothing
} else {
window.__hpaBridgeLoaded = true;

let stopRequested = false;
const pending = new Map();
let reqCounter = 0;

// Listen for responses from MAIN world (content-page.js)
window.addEventListener('message', (event) => {
  if (!event.data || event.data.hpaSource !== 'main') return;
  const { id, result, error, ok } = event.data;
  const resolve = pending.get(id);
  if (resolve) {
    pending.delete(id);
    resolve({ result, error, ok });
  }
});

// RPC: call a function in MAIN world, wait for result
function callPage(fn, ...args) {
  return new Promise((resolve) => {
    const id = ++reqCounter;
    pending.set(id, resolve);
    window.postMessage({ hpaSource: 'isolated', id, fn, args }, '*');
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ ok: false, error: 'Timeout: ' + fn });
      }
    }, 30000);
  });
}

function sendStatus(status, extra = {}) {
  try {
    chrome.runtime.sendMessage({ type: 'AUTOMATION_STATUS', status, ...extra });
  } catch (e) {}
}

// ── Entry point ────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'START_AUTOMATION') {
    stopRequested = false;
    runAutomation(msg.masterPrompt, msg.storyText, msg.scenes);
  }
  if (msg.type === 'STOP_AUTOMATION') {
    stopRequested = true;
  }
});

// ── Automation flow ────────────────────────────────────────────────────────

async function runAutomation(masterPrompt, storyText, scenes) {
  try {
    // Step 1: Master Prompt
    sendStatus('sending_master');
    await sendAndWaitForReply(masterPrompt, 90);
    if (stopRequested) return;

    // Step 2: Story — wait for ChatGPT to ask for it
    sendStatus('sending_story');
    await delay(1500);
    await sendAndWaitForReply(storyText, 120);
    if (stopRequested) return;

    // Step 3: Numbered scenes list
    sendStatus('sending_scenes_list');
    await delay(1500);
    const numberedList = scenes
      .map((s, i) => `${i + 1}. ${stripLeadingNumber(s)}`)
      .join('\n');
    await sendAndWaitForReply(numberedList, 120);
    if (stopRequested) return;

    // Step 4: Each scene one by one
    for (let i = 0; i < scenes.length; i++) {
      if (stopRequested) return;

      sendStatus('scene_sent', { sceneIndex: i, scene: scenes[i] });
      await delay(1500);

      // Send scene number + full scene text
      const sceneMsg = `${i + 1}. ${stripLeadingNumber(scenes[i])}`;
      await typeOnly(sceneMsg);

      sendStatus('waiting', {
        detail: `Scene ${i + 1}-এর output আসছে...`,
        current: i
      });

      // Wait for reply to fully complete (no keyword check — just streaming done)
      await waitForReplyComplete(180);
      if (stopRequested) return;

      const replyRes = await callPage('getLastReply');
      const output = replyRes.result || '';

      sendStatus('scene_done', { sceneIndex: i, scene: scenes[i], output });
      // NOTE: background.js handles saving to automationResults when it receives
      // the scene_done message above — do NOT also save here or scenes duplicate.

      // Always wait after scene_done — for the last scene this ensures background.js
      // finishes saving results before all_done is sent (prevents race condition).
      await delay(2000);
    }

    sendStatus('all_done');
  } catch (err) {
    sendStatus('error', { message: err.message });
  }
}

// ── Core helpers ───────────────────────────────────────────────────────────

// Type text into chatbox AND send, then wait for full reply
async function sendAndWaitForReply(text, timeoutSec = 90) {
  const res = await callPage('typeAndSend', text);
  if (!res.ok) throw new Error(res.error || 'Message পাঠানো যায়নি');
  await waitForReplyComplete(timeoutSec);
}

// Type text into chatbox AND send (without waiting for reply)
async function typeOnly(text) {
  const res = await callPage('typeAndSend', text);
  if (!res.ok) throw new Error(res.error || 'Message পাঠানো যায়নি');
}

// ── Streaming detection ────────────────────────────────────────────────────

// Wait for ChatGPT to START streaming (stop button to appear)
async function waitForStreamingStart(timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (stopRequested) return false;
    const s = await callPage('isStreaming');
    if (s.result) return true;
    await delay(300);
  }
  return false; // might have responded instantly before we could detect it
}

// Wait for current reply to fully complete
async function waitForReplyComplete(timeoutSec = 180) {
  // First wait for streaming to START (up to 25 seconds)
  const started = await waitForStreamingStart(25000);

  if (!started) {
    // ChatGPT didn't trigger streaming indicator — maybe instant/error
    // Give it a couple of extra seconds just in case
    await delay(3000);
    return;
  }

  // Now wait for streaming to END
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    if (stopRequested) return;
    const s = await callPage('isStreaming');
    if (!s.result) {
      // Double-check: wait 1 second and confirm it's truly done
      await delay(1000);
      const s2 = await callPage('isStreaming');
      if (!s2.result) return; // Confirmed: streaming fully ended
    }
    await delay(400);
  }
  // Timeout — move on anyway
}

// ── Utils ──────────────────────────────────────────────────────────────────

function stripLeadingNumber(s) {
  // Remove leading "1." or "1. " or "১." etc
  return s.trim().replace(/^[\d]+[\.\)]\s*/, '');
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

} // end guard
