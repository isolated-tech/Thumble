// Development-only receiver fixture. This file is never packaged in a receiver.
import { builtInProfiles, BUTTONS } from '../../controller/src/index.js';
import { copy, issues } from './model.js';
const fresh = () => ({
  simulated: true, scenario: 'unpaired', platform: 'Preview · macOS / Windows / Linux',
  profiles: builtInProfiles.map(profile => ({ profile: copy(profile), revision: 1, editable: false, origin: 'builtin' })), active: null, activationRevision: 0,
  receiver: { running: true, connected: false, ready: false, detail: 'Simulated receiver · ready to pair' },
  phone: { remembered: false, paused: false, transport: null, lastInputMs: null }, attention: null, keysAccess: true,
  sharing: { active: false, endsAt: null }, features: { chatgptPairing: location.hash === '#chatgpt' },
  input: { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
  sync: { detail: 'ConsolePort: waiting for /reload' },
  settings: { syncEnabled: true, startAtLogin: false, wowPaths: [] }, pairing: null,
});
let state = fresh();
try {
  const saved = JSON.parse(sessionStorage.getItem('thumble-studio-preview'));
  if (saved?.profiles?.length && saved.phone) state = saved;
} catch { /* A corrupt development fixture resets safely. */ }
// Open the preview at #chatgpt to show the hidden “Pair through ChatGPT” feature.
state.features = { chatgptPairing: location.hash === '#chatgpt' };
if (!state.sharing) state.sharing = { active: false, endsAt: null };
const persist = () => sessionStorage.setItem('thumble-studio-preview', JSON.stringify(state));
// A QR-like stand-in drawn on a canvas; the real receivers render a real code.
function fakeCode() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 25 * 8;
  const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 200); g.fillStyle = '#1d1d1f';
  let r = Math.floor(Math.random() * 9999); const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  const finder = (x, y) => x >= 0 && y >= 0 && x < 7 && y < 7 && (x === 0 || y === 0 || x === 6 || y === 6 || (x > 1 && x < 5 && y > 1 && y < 5));
  for (let y = 0; y < 25; y++) for (let x = 0; x < 25; x++) {
    const zone = (x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16);
    if (zone ? finder(x, y) || finder(x - 18, y) || finder(x, y - 18) : rnd() > 0.52) g.fillRect(x * 8, y * 8, 8, 8);
  }
  return canvas.toDataURL('image/png').split(',')[1];
}
const pairing = () => ({ png: fakeCode(), expiresAt: Date.now() + 120000 });
// While "connected", the simulated phone presses a short loop of buttons so live previews light up.
const LOOP = [[], ['a'], ['a', 'lt'], ['lt'], ['rb'], ['x'], ['lx'], ['lx', 'a'], []];
let frame = 0;
setInterval(() => {
  frame = (frame + 1) % LOOP.length;
  const held = state.scenario === 'connected' ? LOOP[frame] : [];
  state.input = { buttons: BUTTONS.reduce((mask, b, i) => mask | (held.includes(b) ? 1 << i : 0), 0), lt: held.includes('lt') ? 1 : 0, rt: 0, lx: held.includes('lx') ? 0.8 : 0, ly: 0, rx: 0, ry: 0 };
  if (state.phone) state.phone.lastInputMs = state.scenario === 'connected' ? 8 + (frame * 7) % 11 : null;
}, 650);

function simulate(name) {
  const remembered = name !== 'unpaired';
  state.scenario = name;
  state.receiver = { running: name !== 'missing-driver', connected: ['connected', 'paused', 'pending', 'stale-edit', 'plan'].includes(name), ready: name === 'connected',
    detail: name === 'missing-driver' ? 'Gamepad driver unavailable. Open Driver & permissions to finish setup.' : name === 'pending' ? 'Waiting for phone layout acknowledgement' : `Simulated receiver · ${name}` };
  if (state.receiver.connected) Object.assign(state.receiver, { layoutAcknowledged: name !== 'pending', revision: state.activationRevision, viewport: { width: 844, height: 390 } });
  state.phone = { remembered, paused: name === 'paused', transport: state.receiver.connected ? 'UDP + WebSocket' : null, lastInputMs: null };
  state.attention = name === 'missing-driver' ? 'access' : name === 'plan' ? 'plan' : null;
  state.pairing = remembered && name !== 'missing-driver' ? state.pairing : pairing();
  if (name === 'stale-edit') {
    const entry = [...state.profiles].reverse().find(e => e.editable);
    if (entry) { entry.revision++; entry.profile.name += ' (phone edit)'; }
  }
}
if (state.scenario === 'unpaired' && !state.pairing) state.pairing = pairing();

window.thumblePreviewHost = async (operation, payload) => {
  if (operation === 'save') {
    const problems = issues(payload.profile, payload.viewport); if (problems.length) throw Error(problems[0]);
    const entry = state.profiles.find(e => e.profile.id === payload.profile.id);
    if (entry && (!entry.editable || entry.revision !== payload.expectedProfileRevision)) throw Error('This controller changed elsewhere. Reopen it before saving.');
    if (entry) { entry.profile = copy(payload.profile); entry.revision++; }
    else if (payload.expectedProfileRevision === 0) state.profiles.push({ profile: copy(payload.profile), revision: 1, editable: true, origin: 'desktop' });
    else throw Error('Controller no longer exists.');
  } else if (operation === 'activate') {
    const entry = state.profiles.find(e => e.profile.id === payload.profileId);
    if (!entry || entry.revision !== payload.profileRevision || state.activationRevision !== payload.expectedActivationRevision) throw Error('Selection changed. Refresh before sending.');
    state.active = { profile: copy(entry.profile), profileRevision: entry.revision, revision: ++state.activationRevision };
    state.receiver.ready = false; state.receiver.layoutAcknowledged = false;
    const revision = state.activationRevision;
    setTimeout(() => { if (state.receiver.connected && revision === state.activationRevision) { state.receiver.ready = true; state.receiver.layoutAcknowledged = true; state.receiver.revision = revision; state.receiver.detail = 'Simulated phone acknowledged the selected controller'; persist(); } }, 1800);
  } else if (operation === 'delete') {
    const index = state.profiles.findIndex(e => e.profile.id === payload.profileId);
    if (index < 0 || !state.profiles[index].editable || state.active?.profile.id === payload.profileId || state.profiles[index].revision !== payload.expectedProfileRevision || payload.expectedActivationRevision !== state.activationRevision) throw Error('Controller changed or is selected. Refresh and try again.');
    state.profiles.splice(index, 1);
  } else if (operation === 'simulate') simulate(payload.state);
  else if (operation === 'settings') Object.assign(state.settings, payload);
  else if (operation === 'disconnect') { simulate('disconnected'); state.receiver.detail = 'Simulated phone disconnected'; }
  else if (operation === 'forget') simulate('unpaired');
  else if (operation === 'retry') { if (state.scenario === 'missing-driver') simulate('unpaired'); state.receiver.running = true; }
  else if (operation === 'pair-chatgpt') state.sharing = { active: true, endsAt: Date.now() + 600000 };
  else if (operation === 'stop-chatgpt') state.sharing = { active: false, endsAt: null };
  else if (operation === 'new-code') state.pairing = pairing();
  else if (operation === 'choose-wow-folder') state.settings.wowPaths = ['/Applications/World of Warcraft'];
  else if (operation === 'export') {
    const blob = new Blob([JSON.stringify(payload.profile, null, 2)], { type: 'application/json' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'controller.json'; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } else if (!['snapshot', 'copy-pairing', 'setup-driver'].includes(operation)) throw Error('Unknown preview operation.');
  persist(); return operation === 'export' ? { exported: true } : copy(state);
};
