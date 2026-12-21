import {
  Editor, copy, newProfile, canvasSize, outputNames, outputs, moveControl, updateControl, setOutput, addControl, removeControl,
  acknowledged, signature, controlBox, labelColor, profileState, setChord, desktopProfile, controlName, controlGroup, groupOrder,
  canAdd, layoutProblems, suggestFix, resizeControl, snapFrame, phoneViewport, phoneStatus, builtInIds,
} from './model.js';
import { defaultProfile, builtInProfiles, keyChordLabel, BUTTONS } from '../../controller/src/index.js';
import { request } from './bridge.js';

/* Thumble companion: Home, Controllers, Design and Games around one sidebar.
   Matches the "Thumble for Mac" boards on the receiver redesign canvas. The same
   bundle runs in macOS WebKit and Windows/Linux Qt WebEngine. */

const root = document.querySelector('#app');
let snapshot, editor, page = 'home', mode = 'edit', busy = false, dragging = false;
let viewport = { ...canvasSize };
let mutationEpoch = 0, showAreas = true, filter = 'all', query = '', libraryId = null, sheet = null, recording = false, conflictSeen = null;
let game = 'wow', dropping = false, toast = null, toastTimer = null, sending = null, lastPressed = [];
const uid = prefix => `${prefix}-${crypto.randomUUID().replaceAll('-', '')}`;
window.thumbleHasUnsavedChanges = () => !!editor?.dirty;

/* ---------- DOM helpers. Profile text only ever becomes text nodes. ---------- */
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false && !['checked', 'disabled'].includes(key)) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') node.className = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked' || key === 'disabled') node[key] = !!value;
    else if (key === 'style') Object.assign(node.style, value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) if (child !== undefined && child !== null && child !== false) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
};
const SVG = {
  plus: '<path d="M12 5v14M5 12h14"/>', undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>', redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>', warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  home: '<path d="M3 11 12 3l9 8v10H3z"/>', grid: '<path d="M3 4h7v7H3zM14 4h7v7h-7zM3 14h7v6H3zM14 14h7v6h-7z"/>', pen: '<path d="M15.5 4l4.5 4.5L9 19.5H4.5V15z"/>',
  shield: '<path d="M12 2.5l7.5 3v6c0 4.5-3.3 8-7.5 10-4.2-2-7.5-5.5-7.5-10v-6z"/>', phone: '<rect x="6" y="2" width="12" height="20" rx="3"/>',
  keys: '<path d="M2.5 6.5h19v11h-19zM6 10h1.5M10 10h1.5M14 10h1.5M7.5 14h9"/>', chat: '<path d="M3 4.5h18v12H10l-4.5 4v-4H3z"/>', download: '<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>',
  gamepad: '<path d="M8.3 6h7.4a4 4 0 0 1 3.9 3.1l1.3 5.6a2.3 2.3 0 0 1-3.9 2.1L15 14.6H9l-2 2.2a2.3 2.3 0 0 1-3.9-2.1l1.3-5.6A4 4 0 0 1 8.3 6Z"/>',
};
const icon = (name, width = 2) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 24 24'); node.setAttribute('fill', 'none'); node.setAttribute('stroke', 'currentColor');
  node.setAttribute('stroke-width', width); node.setAttribute('stroke-linecap', 'round'); node.setAttribute('stroke-linejoin', 'round'); node.setAttribute('aria-hidden', 'true');
  node.innerHTML = SVG[name]; return node;
};
const btn = (text, action, attrs = {}) => el('button', { type: 'button', class: 'btn', onClick: () => action(), ...attrs }, text);
const link = (text, action, attrs = {}) => el('button', { type: 'button', class: 'link', onClick: () => action(), ...attrs }, text);
const toggle = (checked, action, label, attrs = {}) => el('button', { type: 'button', class: 'tog', role: 'switch', 'aria-checked': String(!!checked), 'aria-label': label, onClick: () => action(!checked), ...attrs });
const pill = (text, tone = '', dot = true) => el('span', { class: `pill ${tone}` }, dot && el('i'), text);
const row = (title, detail, ...accessory) => el('div', { class: 'row' }, el('div', { class: 'rt' }, el('b', {}, title), detail && el('span', {}, detail)), accessory);
const fr = (label, ...value) => el('div', { class: 'fr' }, el('span', {}, label), ...value);
const note = text => el('p', { class: 'note' }, text);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Icon tiles are neutral; only a problem count is red. (The colour argument is kept for call sites.)
const ri = (color, content) => el('span', { class: `ri${color === '#C4271D' ? ' bad' : ''}` }, typeof content === 'string' && content.length > 1 ? icon(content) : content);
const currentEntry = () => snapshot?.profiles.find(entry => entry.profile.id === editor?.profile.id);
const mappingOf = (profile, id) => profile.mappings.find(m => m.controlId === id);
const isMac = () => /mac/i.test(snapshot?.platform ?? navigator.platform);
const phoneOnline = () => !!snapshot?.receiver.running && !!snapshot.receiver.connected;
const activeEntry = () => snapshot?.profiles.find(e => e.profile.id === snapshot.active?.profile.id);
const originOf = entry => entry.origin ?? (builtInIds.has(entry.profile.id) ? 'builtin' : 'desktop');
const originNames = { builtin: 'Built in', phone: 'Made on phone', desktop: 'Made on this computer', account: 'From your account' };
const typeNames = { button: 'Button', trigger: 'Trigger', stick: 'Stick', key: 'Keyboard key', mouse: 'Mouse button', trackpad: 'Trackpad' };
const sendsLabel = mapping => !mapping ? '' : mapping.outputs[0]?.startsWith('key:') ? keyChordLabel(mapping.outputs) : outputNames[mapping.outputs[0]] ?? mapping.outputs[0];
const countText = profile => Object.entries(profile.controls.reduce((all, c) => ({ ...all, [c.type]: (all[c.type] ?? 0) + 1 }), {}))
  .map(([t, n]) => `${n} ${typeNames[t].toLowerCase()}${n === 1 ? '' : 's'}`).join(', ');
const sendsSummary = profile => {
  const keys = profile.mappings.filter(m => /^(key|mouse):/.test(m.outputs[0])).length, pad = profile.mappings.length - keys;
  return pad && keys ? `Gamepad + ${plural(keys, 'key')}` : keys ? 'Keys and mouse' : 'Gamepad';
};

/** Where the phone stands, for the sidebar card and Home. */
function phoneState() {
  const r = snapshot.receiver;
  if (!r.running || snapshot.attention === 'access') return 'attention';
  if (r.connected) return snapshot.attention === 'plan' ? 'attention' : snapshot.phone?.paused ? 'paused' : 'live';
  if (snapshot.phone?.remembered) return 'waiting';
  return 'none';
}

/* ---------- live input ---------- */
/** Outputs the virtual controller is holding right now (display only). */
function heldOutputs() {
  const input = snapshot?.input;
  if (!input || !phoneOnline()) return new Set();
  const held = new Set(BUTTONS.filter((_, i) => input.buttons & (1 << i)));
  if (input.lt > 0.1) held.add('lt');
  if (input.rt > 0.1) held.add('rt');
  if (Math.hypot(input.lx, input.ly) > 0.2) held.add('lx');
  if (Math.hypot(input.rx, input.ry) > 0.2) held.add('rx');
  return held;
}
/** Control ids of `profile` that light up, only when it is the layout on the phone. */
function litControls(profile) {
  if (!profile || snapshot?.active?.profile.id !== profile.id && !(profile.id === defaultProfile.id && !snapshot?.active)) return new Set();
  const held = heldOutputs();
  return new Set(profile.mappings.filter(m => m.outputs.some(o => held.has(o))).map(m => m.controlId));
}
/** Refresh only what live input changes, without rebuilding the page. */
function updateLive() {
  for (const view of root.querySelectorAll('[data-live-profile]')) {
    const profile = view.dataset.liveProfile === editor?.profile.id && page === 'design' ? editor.profile : snapshot.profiles.find(e => e.profile.id === view.dataset.liveProfile)?.profile ?? defaultProfile;
    const lit = litControls(profile);
    for (const face of view.querySelectorAll('[data-cid]')) face.classList.toggle('lit', lit.has(face.dataset.cid));
  }
  const held = [...heldOutputs()];
  if (held.length) lastPressed = held;
  for (const node of root.querySelectorAll('[data-live]')) node.textContent = liveText(node.dataset.live);
}
function liveText(kind) {
  if (kind === 'last') return snapshot.phone?.lastInputMs != null && phoneOnline() ? `${snapshot.phone.lastInputMs} ms ago` : '—';
  if (kind === 'pressed') return lastPressed.length ? lastPressed.map(o => outputNames[o] ?? o).join(' + ') : 'Nothing yet';
  if (kind === 'sends') return lastPressed.length ? lastPressed.map(o => `Gamepad ${outputNames[o] ?? o}`).join(', ') : '—';
  return '';
}

/* ---------- phone previews ---------- */
const abxy = { a: '#30D158', b: '#FF6961', x: '#64A8FF', y: '#FFD60A' };
function faceKind(control, mapping) {
  const output = mapping?.outputs[0];
  if (control.type === 'stick') return 'stick';
  if (control.type === 'trackpad') return 'pad';
  if (control.type === 'button' && ['a', 'b', 'x', 'y'].includes(output)) return 'round';
  if (control.type === 'button' && ['start', 'back', 'guide', 'ls', 'rs'].includes(output)) return 'small';
  return 'rect';
}
function glyph(control, mapping) {
  const output = mapping?.outputs[0];
  const kind = control.type === 'stick' ? 'stk' : control.type === 'trigger' || ['lb', 'rb'].includes(output) ? 'bar' : control.type === 'key' ? 'key' : control.type === 'mouse' ? 'mouse' : control.type === 'trackpad' ? 'pad' : ['up', 'down', 'left', 'right'].includes(output) ? 'dpad' : 'bt';
  return el('span', { class: `g ${kind}`, 'aria-hidden': 'true' });
}
/** Face geometry inside a control's touch area, as percentages of that area. */
function faceBox(control, kind, view) {
  const f = controlBox(control, view), w = f.width * view.width, h = f.height * view.height;
  if (kind === 'stick') return { left: 0, top: 0, width: 100, height: 100, radius: '50%' };
  if (kind === 'round' || kind === 'small') {
    const d = Math.min(w, h) * (kind === 'small' ? .72 : 1);
    return { left: (w - d) / 2 / w * 100, top: (h - d) / 2 / h * 100, width: d / w * 100, height: d / h * 100, radius: '50%' };
  }
  const inset = Math.min(5, w / 6, h / 6);
  return { left: inset / w * 100, top: inset / h * 100, width: (w - inset * 2) / w * 100, height: (h - inset * 2) / h * 100, radius: kind === 'pad' ? '1.6cqw' : '1.1cqw' };
}
const fontFor = (kind, control) => kind === 'round' ? '2.3cqw' : kind === 'small' ? '1.25cqw' : kind === 'pad' ? '1.5cqw' : control.type === 'key' || control.type === 'mouse' ? '1.6cqw' : '1.7cqw';
/** Read-only drawing of a controller on a phone screen, with labels. */
function phoneView(profile, { live = false, dim = false, lit = new Set(), view = viewport, label } = {}) {
  return el('div', { class: 'pv-frame' }, el('div', { class: `pv${dim ? ' dim' : ''}`, role: 'img', 'aria-label': label ?? `${profile.name} layout`, style: { aspectRatio: `${view.width}/${view.height}` }, 'data-live-profile': live ? profile.id : undefined },
    profile.controls.map(control => {
      const mapping = mappingOf(profile, control.id), kind = faceKind(control, mapping), f = controlBox(control, view), face = faceBox(control, kind, view);
      const output = mapping?.outputs[0], textColor = control.color ? labelColor(control.color) : abxy[output];
      return el('span', { class: `f${kind === 'stick' ? ' stick' : ''}${lit.has(control.id) ? ' lit' : ''}`, 'data-cid': control.id, 'aria-hidden': 'true', style: {
        left: `${(f.x + f.width * face.left / 100) * 100}%`, top: `${(f.y + f.height * face.top / 100) * 100}%`, width: `${f.width * face.width}%`, height: `${f.height * face.height}%`,
        borderRadius: face.radius, fontSize: fontFor(kind, control), ...(control.color ? { background: control.color } : {}), ...(textColor ? { color: textColor } : {}) } }, kind === 'stick' ? '' : controlName(control));
    })));
}

/* ---------- requests, toasts, sheets ---------- */
function notify(text, { error = false, action, actionLabel, sticky = false } = {}) {
  clearTimeout(toastTimer);
  toast = { text, error, action, actionLabel };
  document.querySelector('#toast')?.replaceWith(toastView());
  if (!document.querySelector('#toast')) root.append(toastView());
  if (!sticky) toastTimer = setTimeout(() => { toast = null; document.querySelector('#toast')?.remove(); }, error ? 7000 : 3600);
  const live = document.querySelector('#announce'); if (live) live.textContent = text;
}
const status = (text, error = false) => notify(text, { error });
function toastView() {
  if (!toast) return '';
  return el('div', { id: 'toast', class: `toast${toast.error ? ' err' : ''}`, role: toast.error ? 'alert' : 'status' },
    !toast.error && icon('check', 2.4), el('span', {}, toast.text),
    toast.action && link(toast.actionLabel, () => { const action = toast.action; toast = null; document.querySelector('#toast')?.remove(); action(); }),
    el('button', { type: 'button', class: 'x', 'aria-label': 'Dismiss', onClick: () => { toast = null; document.querySelector('#toast')?.remove(); } }, '×'));
}
async function perform(operation, payload = {}, success) {
  if (busy) return;
  mutationEpoch++;
  busy = true; root.inert = true;
  let ok = false;
  try {
    const result = await request(operation, payload);
    if (result?.profiles) { snapshot = result; viewport = phoneViewport(result) ?? viewport; }
    ok = true;
    if (success) await success(result);
    return result;
  } catch (error) { status(error.message, true); }
  finally { busy = false; root.inert = false; render(); if (!ok) afterFailure(operation); }
}
function afterFailure(operation) {
  const entry = currentEntry();
  if (operation === 'save' && entry && entry.revision !== editor.revision && editor.dirty) openConflict(entry);
}
function openSheet(next) { sheet = next; render(); }
function closeSheet() { sheet = null; render(); }
function confirmSheet(title, detail, confirm, action, { danger = false, profile } = {}) { openSheet({ kind: 'confirm', title, detail, confirm, action, danger, profile }); }
function openConflict(entry) { conflictSeen = entry.revision; openSheet({ kind: 'conflict' }); }

/** Leaving Design with unsaved changes asks first, like a document window. */
function go(next) {
  if (next === page) return;
  if (page === 'design' && editor?.dirty) return openSheet({ kind: 'unsaved', next: () => { page = next; recording = false; render(); } });
  page = next; recording = false; mode = 'edit'; render();
}
const dirtyConfirm = action => editor?.dirty ? openSheet({ kind: 'unsaved', next: action }) : action();

/* ---------- editing ---------- */
function loadEntry(entry, keepSelection = false) {
  const selected = editor?.selected;
  editor = new Editor(entry.profile, entry.revision);
  if (keepSelection && entry.profile.controls.some(c => c.id === selected)) editor.selected = selected;
  conflictSeen = null;
}
function edit(profile) { editor.commit(profile); render(); }
function tryEdit(change) { try { edit(change()); } catch (error) { status(error.message, true); } }
function withoutProp(profile, id, key) { return { ...profile, controls: profile.controls.map(c => { if (c.id !== id) return c; const next = { ...c }; delete next[key]; return next; }) }; }
function select(id) { editor.selected = id; recording = false; mode = 'edit'; render(); }
function add(type) {
  tryEdit(() => {
    let profile = addControl(editor.profile, type === 'dpad' ? 'button' : type, uid(type === 'dpad' ? 'button' : type), viewport);
    const control = profile.controls.at(-1);
    if (type === 'dpad') {
      const used = new Set(profile.mappings.flatMap(m => m.outputs));
      const direction = ['up', 'down', 'left', 'right'].find(o => !used.has(o)) ?? 'up';
      profile = setOutput(profile, control.id, direction);
      profile = updateControl(profile, control.id, { label: outputNames[direction] });
    }
    editor.selected = control.id; mode = 'edit';
    return profile;
  });
}
function remove(id) { tryEdit(() => { const profile = removeControl(editor.profile, id); editor.selected = null; return profile; }); }
function createController(source = defaultProfile, name) {
  const profile = newProfile(uid('desktop'), source);
  if (name) profile.name = name.slice(0, 80);
  editor = new Editor(profile, 0); editor.saved = null; page = 'design'; mode = 'edit'; sheet = null; render();
}
function save(after) {
  const problems = layoutProblems(editor.profile, viewport);
  if (problems.length) { editor.selected = null; status(`Fix ${plural(problems.length, 'layout problem')} before saving.`, true); render(); return; }
  if (currentEntry() && !currentEntry().editable) {
    confirmSheet('Save your own copy?', 'Built-in and account controllers stay as they are. Your changes are saved as a new controller.', 'Save copy', () => {
      const next = newProfile(uid('desktop'), editor.profile);
      next.name = editor.profile.name.endsWith(' copy') ? editor.profile.name : `${editor.profile.name} copy`.slice(0, 80);
      editor.profile = next; editor.revision = 0; persist(after);
    });
  } else persist(after);
}
/** Saving the controller your phone uses sends the new revision right away. */
function persist(after) {
  const profile = copy(editor.profile), selected = editor.selected, wasActive = snapshot.active?.profile.id === profile.id;
  sheet = null;
  perform('save', { profile, expectedProfileRevision: editor.revision, viewport }, async () => {
    const entry = snapshot.profiles.find(item => item.profile.id === profile.id);
    editor.load(profile, entry.revision);
    if (profile.controls.some(c => c.id === selected)) editor.selected = selected;
    if (wasActive) {
      const online = phoneOnline();
      busy = false; root.inert = false;
      await activate(entry, online ? `Saved. Your phone switched to “${profile.name}”.` : `Saved. Your phone gets “${profile.name}” when it connects.`);
    } else notify('Saved.', { action: () => activate(snapshot.profiles.find(e => e.profile.id === profile.id)), actionLabel: 'Use on phone' });
    after?.();
  });
}
function exportProfile(profile) { perform('export', { profile }, result => { if (result.exported) notify('Controller exported.'); }); }
/** Pick a controller for the phone. The phone pauses and confirms; the card shows "Sending" until then. */
function activate(entry, done) {
  if (!entry) return;
  if (entry.profile.id === editor?.profile.id && editor.dirty) return status('Save this controller before using it on your phone.', true);
  const problems = layoutProblems(entry.profile, viewport);
  if (problems.length) return status(`${entry.profile.name} has ${plural(problems.length, 'layout problem')}. Open it in Design to fix them.`, true);
  const online = phoneOnline();
  return perform('activate', { profileId: entry.profile.id, profileRevision: entry.revision, expectedActivationRevision: snapshot.activationRevision, viewport }, () => {
    sending = online ? { id: entry.profile.id, activation: snapshot.activationRevision, startedAt: Date.now() } : null;
    notify(done ?? (online ? `Sending “${entry.profile.name}”. Resume on your phone when it confirms.` : `Selected. Your phone gets “${entry.profile.name}” when it connects.`));
  });
}
const isSending = id => sending?.id === id && !(acknowledged(snapshot) && snapshot.activationRevision === sending.activation);

/* ---------- shell ---------- */
// Every scrolled area keeps its position when the same page redraws (receiver updates
// arrive while the person is scrolling). Areas are matched by tag, class and order.
let renderedPage = null;
const scrollKey = node => node.tagName + '.' + [...node.classList].sort().join('.');
function scrollPositions() {
  const seen = new Map(), positions = new Map();
  for (const node of root.querySelectorAll('*')) {
    if (!node.scrollTop && !node.scrollLeft) continue;
    const key = scrollKey(node), n = seen.get(key) ?? 0; seen.set(key, n + 1);
    positions.set(`${key}#${n}`, [node.scrollTop, node.scrollLeft]);
  }
  return positions;
}
function restoreScroll(positions) {
  if (!positions?.size) return;
  const seen = new Map();
  for (const node of root.querySelectorAll('*')) {
    const key = scrollKey(node);
    if (![...positions.keys()].some(k => k.startsWith(key + '#'))) continue;
    const n = seen.get(key) ?? 0; seen.set(key, n + 1);
    const position = positions.get(`${key}#${n}`);
    if (position) [node.scrollTop, node.scrollLeft] = position;
  }
}
function render() {
  if (!snapshot || !editor) return;
  if (sending && !isSending(sending.id)) sending = null;
  const active = document.activeElement, key = active?.dataset?.key;
  const scrolled = renderedPage === page ? scrollPositions() : null;
  const body = page === 'home' ? homePage() : page === 'controllers' ? controllersPage() : page === 'design' ? designPage() : gamesPage();
  root.replaceChildren(sidebar(), el('main', { class: 'cmain', inert: sheet ? true : undefined }, body.toolbar, el('div', { class: 'cpage' }, body.content)),
    sheet ? sheetView() : '', toastView(), el('div', { id: 'announce', class: 'vh', 'aria-live': 'polite' }));
  root.querySelector('.sidebar-wrap')?.toggleAttribute('inert', !!sheet);
  const target = key && root.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (target) target.focus({ preventScroll: true }); else if (sheet) root.querySelector('.sheet [data-autofocus]')?.focus();
  restoreScroll(scrolled);
  renderedPage = page;
  updateLive();
}
const toolbar = (title, ...right) => el('header', { class: 'ctool' }, el('h1', {}, title), snapshot.simulated && el('span', { class: 'sim', title: 'Preview only. No real receiver is connected.' }, 'SIMULATED'), right);
function sidebar() {
  const items = [['home', 'Home', '#0A64D8', 'home'], ['controllers', 'Controllers', '#5E5CE6', 'grid'], ['design', 'Design', '#C2410C', 'pen'], ['games', 'Games', '#8A5A12', 'shield']];
  const state = phoneState(), activeName = snapshot.active?.profile.name ?? defaultProfile.name;
  const P = {
    live: ['ok', 'Live', `${activeName} · ${snapshot.phone?.transport?.startsWith('UDP') === false ? 'TLS' : 'Wi-Fi'}`],
    paused: ['warn', 'Paused', 'Resume on your phone to play'],
    waiting: ['warn', 'Away', 'Reconnects on the same Wi-Fi'],
    none: ['', 'Not paired', 'Scan a code to start playing'],
    attention: ['bad', 'Needs you', 'See the note on Home'],
  }[state];
  return el('nav', { class: 'cside sidebar-wrap', 'aria-label': 'Thumble' },
    items.map(([id, name, color, glyphName]) => el('button', { type: 'button', class: 'nav', 'aria-current': page === id ? 'page' : undefined, onClick: () => go(id) }, ri(color, icon(glyphName, 2.2)), el('span', { class: 'l' }, name))),
    el('div', { class: 'phonecard', role: 'status' },
      el('div', { class: 'top' }, el('i', { class: `dot ${P[0]}` }), el('b', {}, 'Your phone'), el('span', { class: 'st', style: { color: P[0] ? `var(--${P[0]})` : 'var(--sec)' } }, P[1])),
      el('span', { class: 'd' }, P[2]),
      state === 'none' && btn('Pair a phone', () => openSheet({ kind: 'pair' }))));
}

/* ---------- Home ---------- */
function homePage() {
  const r = snapshot.receiver, state = phoneState(), settings = snapshot.settings ?? {};
  const activeProfile = snapshot.active?.profile ?? defaultProfile, entry = activeEntry();
  const unpaired = !r.connected && !snapshot.phone?.remembered && snapshot.attention !== 'access' && r.running;
  const content = [];
  if (snapshot.attention === 'access' || !r.running) content.push(el('div', { class: 'banner warn' }, ri('#C46A00', '!'),
    el('div', { class: 'rt', style: { flex: 1 } }, el('b', {}, snapshot.attention === 'access' ? 'Let Thumble be a game controller' : 'The receiver isn’t running'),
      el('span', {}, snapshot.attention === 'access' ? 'macOS asks once. Until then your phone can’t connect and games see nothing.' : r.detail || 'Restart it to connect your phone.')),
    btn(isMac() ? 'Open System Settings' : 'Driver and permissions…', () => perform('setup-driver'), { class: 'btn pri' }), btn('Check again', () => perform('retry'))));
  if (snapshot.attention === 'plan') content.push(el('div', { class: 'banner info' }, ri('#0A64D8', 'phone'),
    el('div', { class: 'rt', style: { flex: 1 } }, el('b', {}, 'No active plan · every button was released'),
      el('span', {}, 'Start a free trial or restore your plan in Thumble on your phone, then tap Resume there. Designing controllers still works.'))));
  if (unpaired) content.push(pairHero());
  else {
    const PILL = { live: ['ok', 'Live'], paused: ['warn', 'Paused'], waiting: ['warn', 'Phone away'], attention: ['warn', snapshot.attention === 'plan' ? 'Released' : 'Not connected'], none: ['', 'Not connected'] }[state];
    const sub = state === 'live' ? `${entry ? originNames[originOf(entry)] : 'Built in'} · buttons light up as you press them`
      : state === 'waiting' ? 'Sent to your phone when it reconnects' : state === 'paused' ? 'Paused on your phone. Every button is released.'
      : snapshot.attention === 'plan' ? 'Controls resume when your plan does' : 'Ready once your phone connects';
    const facts = state === 'live' || state === 'paused' ? [['Connection', 'Same Wi-Fi · encrypted', snapshot.phone?.transport?.startsWith('UDP') ? 'UDP' : snapshot.phone?.transport ? 'TLS' : 'Connected'],
        ['Last input', 'Released after 300 ms of silence', el('span', { 'data-live': 'last' }, liveText('last'))], ['Games see', 'Any game that supports a controller', 'Xbox controller']]
      : snapshot.attention === 'plan' ? [['Connection', 'Same Wi-Fi · encrypted', 'Connected'], ['Controller', 'Every button released', 'Idle'], ['Plan', 'Manage it in Thumble on your phone', 'Inactive']]
      : snapshot.attention === 'access' || !r.running ? [['Controller access', isMac() ? 'macOS hasn’t allowed it yet' : r.detail || 'Needs setup', 'Needed'], ['Phone', 'Can connect once access is on', 'Waiting'], ['Games see', 'Nothing yet', '—']]
      : [['Connection', 'Phone remembered', 'Waiting'], ['Last input', 'All buttons released', '—'], ['Games see', 'An idle controller', 'Xbox controller']];
    content.push(el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '16px' } },
      el('section', { class: 'card', style: { flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '14px', padding: '18px' }, 'aria-labelledby': 'hero-h' },
        el('div', { class: 'sec-h' }, el('h2', { id: 'hero-h' }, state === 'live' ? 'On your phone now' : 'Your controller'), pill(PILL[1], PILL[0])),
        el('div', { style: { maxWidth: '600px', width: '100%', alignSelf: 'center', padding: '8px' } }, phoneView(activeProfile, { live: true, dim: state !== 'live', lit: litControls(activeProfile) })),
        el('div', { class: 'acts' }, el('div', { style: { flex: 1, minWidth: '200px', display: 'flex', flexDirection: 'column', gap: '2px' } },
          el('b', { style: { fontSize: '14px' } }, activeProfile.name), el('span', { class: 'sub' }, sub)),
          btn('Switch controller', () => go('controllers')), btn('Edit in Design', () => openInDesign(entry ?? { profile: defaultProfile, editable: false, revision: 0 })))),
      el('section', { style: { flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: '12px' } },
        el('div', { class: 'group' }, facts.map(([k, d, v]) => row(k, d, el('span', { class: 'val' }, v)))),
        state === 'waiting' && el('div', { class: 'card', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          el('b', { style: { fontSize: '13px' } }, 'Not reconnecting?'),
          el('span', { class: 'sub' }, 'Check both are on the same Wi-Fi and Thumble is open on your phone. If this computer’s network changed, pair again.'),
          el('div', { class: 'acts' }, btn('Show pairing code', () => openSheet({ kind: 'pair' })), btn('Forget this phone…', forgetPhone))),
        (state === 'live' || state === 'paused') && el('div', { class: 'acts' }, btn('Disconnect', () => perform('disconnect', {}, () => notify('Phone disconnected. It reconnects without a new code.')))),
        thisComputer(settings))));
  }
  const others = snapshot.profiles.filter(e => e.profile.id !== (snapshot.active?.profile.id ?? defaultProfile.id)).slice(0, unpaired ? 1 : 3);
  content.push(el('section', { style: { display: 'flex', flexDirection: 'column', gap: '10px' }, 'aria-labelledby': 'yours-h' },
    el('div', { class: 'sec-h' }, el('h2', { id: 'yours-h' }, 'Your controllers'), link('See all', () => go('controllers'))),
    el('div', { class: 'gridc' }, others.map(e => el('button', { type: 'button', class: 'lcard', onClick: () => { libraryId = e.profile.id; go('controllers'); } },
      phoneView(e.profile), el('div', { class: 'ct' }, el('div', {}, el('b', {}, e.profile.name), el('span', {}, originNames[originOf(e)]))))),
    el('button', { type: 'button', class: 'lcard add', onClick: () => openSheet({ kind: 'new' }) }, el('span', { class: 'plus', 'aria-hidden': 'true' }, '+'), el('b', {}, 'New controller'), el('span', {}, 'Start from a built-in controller')))));
  if (unpaired) content.push(thisComputer(settings));
  return {
    toolbar: toolbar('Home', !unpaired && btn('Pair another phone', () => openSheet({ kind: 'pair' })), btn('New controller', () => openSheet({ kind: 'new' }), { class: 'btn pri' })),
    content: el('div', { class: 'cbody' }, content),
  };
}
function pairHero() {
  return el('section', { class: 'card', style: { display: 'flex', flexWrap: 'wrap', gap: '28px', alignItems: 'center', padding: '24px' }, 'aria-labelledby': 'pair-h' },
    el('div', { style: { flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: '14px' } },
      el('h1', { class: 'h1', id: 'pair-h' }, 'Pair your phone to start playing'),
      el('p', { class: 'sub', style: { fontSize: '13px' } }, `Your phone becomes an Xbox controller for this computer. Keep both on the same Wi-Fi; gameplay never leaves your network.`),
      el('ol', { class: 'steps' }, el('li', {}, el('i', {}, '1'), el('span', {}, 'Get ', el('b', {}, 'Thumble'), ' on your iPhone or Android phone.')),
        el('li', {}, el('i', {}, '2'), el('span', {}, 'Tap ', el('b', {}, isMac() ? 'Connect Mac' : 'Connect computer'), '.')),
        el('li', {}, el('i', {}, '3'), el('span', {}, 'Point the camera at this code.'))),
      pairActions()),
    pairCode());
}
function pairCode() {
  const p = snapshot.pairing;
  const left = p?.expiresAt ? Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000)) : null;
  return el('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' } },
    p?.png ? el('img', { class: 'qr', width: 224, height: 224, alt: 'Pairing code for your phone', src: `data:image/png;base64,${p.png}` })
      : el('div', { class: 'qr none' }, snapshot.receiver.running ? 'The pairing code appears in a moment.' : 'Start the receiver to show a pairing code.'),
    left != null && el('span', { class: 'sub', style: { fontVariantNumeric: 'tabular-nums' } }, `Single use · new code in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`));
}
// "Pair through ChatGPT" is hidden unless the receiver reports the feature as on.
const chatgptPairing = () => snapshot.features?.chatgptPairing === true;
function pairActions() {
  const sharing = snapshot.sharing?.active;
  return el('div', { class: 'acts' }, btn('Copy pairing link', () => perform('copy-pairing', {}, () => notify('Pairing link copied.')), { disabled: busy || !snapshot.pairing?.png }),
    chatgptPairing() && (sharing ? btn('Stop ChatGPT pairing', () => perform('stop-chatgpt')) : btn('Pair through ChatGPT…', () => perform('pair-chatgpt'))));
}
function forgetPhone() {
  confirmSheet('Forget this phone?', 'Controls are released and the phone can’t reconnect until it scans a new pairing code.', 'Forget Phone',
    () => perform('forget', {}, () => notify('Phone forgotten.')), { danger: true });
}
function thisComputer(settings) {
  return el('section', { style: { display: 'flex', flexDirection: 'column', gap: '6px' }, 'aria-label': 'This computer' },
    el('span', { class: 'k', style: { paddingLeft: '12px' } }, 'This computer'),
    el('div', { class: 'group' },
      row('Start when I sign in', 'So your phone can always find this computer', toggle(settings.startAtLogin, v => perform('settings', { startAtLogin: v }), 'Start when I sign in', { disabled: busy })),
      row('Receiver', snapshot.receiver.detail, btn('Restart', () => perform('retry', {}, () => notify('Receiver restarted.')), { disabled: busy })),
      snapshot.simulated && row('Simulated receiver', 'Preview only. Pick a state to test.', el('select', { class: 'sel-in', style: { width: 'auto' }, 'aria-label': 'Simulated state', onChange: e => perform('simulate', { state: e.target.value }) },
        ['connected', 'paused', 'disconnected', 'unpaired', 'missing-driver', 'plan', 'pending', 'stale-edit'].map(s => el('option', { value: s, selected: snapshot.scenario === s || undefined }, s))))));
}

/* ---------- Controllers ---------- */
async function importFile(file) {
  dropping = false;
  if (!file) return render();
  if (file.size > 60000) return status('Choose a controller JSON file smaller than 60 KB.', true);
  try {
    const profile = JSON.parse(await file.text());
    const problems = layoutProblems(profile, viewport);
    if (problems.length) throw Error(problems[0].title);
    dirtyConfirm(() => createController(profile, String(profile.name)));
  } catch (error) { render(); status(`Could not import controller: ${error.message}`, true); }
}
function controllersPage() {
  const all = snapshot.profiles;
  const shown = all.filter(e => (filter === 'all' || originOf(e) === filter) && e.profile.name.toLowerCase().includes(query.toLowerCase()));
  if (!all.some(e => e.profile.id === libraryId)) libraryId = snapshot.active?.profile.id ?? all[0]?.profile.id;
  const file = el('input', { type: 'file', accept: '.json,application/json', class: 'vh', 'aria-label': 'Import controller JSON', tabIndex: -1, onChange: e => { const f = e.target.files[0]; e.target.value = ''; importFile(f); } });
  const filters = [['all', 'All'], ['builtin', 'Built in'], ['phone', 'Made on phone'], ['desktop', 'Made on this computer'], ['account', 'From your account']];
  const ack = acknowledged(snapshot);
  const body = el('div', { class: 'cbody', 'aria-label': 'Controller library',
    onDragover: e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); if (!dropping) { dropping = true; render(); } } },
    onDrop: e => { e.preventDefault(); importFile(e.dataTransfer.files[0]); } },
  el('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, filters.map(([id, name]) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === id), onClick: () => { filter = id; render(); } },
    name, el('span', { class: 'n' }, id === 'all' ? all.length : all.filter(e => originOf(e) === id).length)))),
  shown.length ? el('div', { class: 'gridc' }, shown.map(entry => {
    const state = profileState(entry, snapshot), badge = isSending(entry.profile.id) ? ['warn', 'Sending'] : state === 'selected' ? (ack || !phoneOnline() ? ['ok', phoneOnline() ? 'On phone' : 'Selected'] : ['warn', 'Sending']) : state === 'draft' ? ['warn', 'Newer than phone'] : null;
    return el('button', { type: 'button', class: 'lcard', 'aria-pressed': String(entry.profile.id === libraryId), 'data-key': `card-${entry.profile.id}`, onClick: () => { libraryId = entry.profile.id; render(); }, onDblclick: () => openInDesign(entry) },
      phoneView(entry.profile), el('div', { class: 'ct' }, el('div', {}, el('b', {}, entry.profile.name), el('span', {}, originNames[originOf(entry)])), badge && pill(badge[1], badge[0])));
  })) : el('div', { class: 'card', style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '36px 24px', textAlign: 'center' } },
    el('span', { class: 'ri', style: { width: '40px', height: '40px', borderRadius: '11px' } }, icon('grid', 1.8)),
    el('b', { style: { fontSize: '14px' } }, query ? 'No controllers match' : filter === 'account' ? 'Nothing from your account yet' : `No controllers ${filters.find(f => f[0] === filter)[1].toLowerCase()} yet`),
    el('span', { class: 'sub', style: { maxWidth: '380px' } }, filter === 'account' ? 'Controllers you adopt from your Thumble account in the phone app land here, next to the ones you make.' : 'Make one in Design, or import a controller JSON file.'),
    btn('Show all controllers', () => { filter = 'all'; query = ''; render(); })),
  note('Controllers made on your phone, in Design or adopted from your Thumble account all live here and go to your phone when you pick one.'),
  dropping && el('div', { class: 'drop', onDragleave: e => { if (!e.currentTarget.contains(e.relatedTarget)) { dropping = false; render(); } } },
    el('div', {}, icon('download', 1.6), el('b', { style: { fontSize: '15px' } }, 'Drop to import a controller'),
      el('span', { style: { fontSize: '12.5px', color: 'var(--text)' } }, 'Thumble checks every control before adding it. Nothing on your phone changes until you pick it.'),
      btn('Cancel', () => { dropping = false; render(); }))));
  const entry = all.find(e => e.profile.id === libraryId);
  return {
    toolbar: toolbar('Controllers', el('label', { class: 'search' }, icon('search'), el('input', { placeholder: 'Search controllers', 'aria-label': 'Search controllers', value: query, 'data-key': 'search', onInput: e => { query = e.target.value; render(); } })),
      file, btn('Import…', () => file.click()), btn('New controller', () => openSheet({ kind: 'new' }), { class: 'btn pri' })),
    content: [body, entry ? controllerInspector(entry) : el('aside', { class: 'insp' }, note('Select a controller.'))],
  };
}
function openInDesign(entry) {
  if (!entry.editable) return dirtyConfirm(() => createController(entry.profile, `${entry.profile.name} copy`));
  if (editor.profile.id === entry.profile.id && editor.revision === entry.revision) { page = 'design'; return render(); }
  dirtyConfirm(() => { loadEntry(entry); page = 'design'; mode = 'edit'; sheet = null; render(); });
}
function controllerInspector(entry) {
  const state = profileState(entry, snapshot), origin = originOf(entry), online = phoneOnline(), ack = acknowledged(snapshot);
  const openedHere = editor.profile.id === entry.profile.id && editor.dirty, sendingNow = isSending(entry.profile.id) || state === 'selected' && online && !ack;
  return el('aside', { class: 'insp', 'aria-label': 'Selected controller' },
    phoneView(entry.profile, { live: state === 'selected', lit: litControls(entry.profile) }),
    el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, el('b', { style: { fontSize: '17px', fontWeight: 600 } }, entry.profile.name),
      el('span', { class: 'sub' }, `${originNames[origin]} · rev ${entry.revision}`)),
    sendingNow && el('div', { class: 'callout warn' }, el('span', { class: 'spin' }), el('div', {}, el('b', {}, 'Sending to your phone…'), 'Buttons are released until your phone confirms the new layout.')),
    el('div', { class: 'acts' },
      state === 'selected' && !sendingNow ? el('span', { class: 'btn okb' }, online ? 'Active on your phone' : 'Selected for your phone')
        : !sendingNow && btn(state === 'draft' ? 'Use latest on phone' : 'Use on phone', () => activate(entry), { class: 'btn pri', disabled: busy || openedHere, title: openedHere ? 'Save your changes in Design first' : undefined }),
      btn(entry.editable ? 'Edit in Design' : 'Edit a copy', () => openInDesign(entry))),
    el('div', { class: 'group' }, row('Controls', null, el('span', { class: 'val' }, countText(entry.profile))), row('Sends', null, el('span', { class: 'val' }, sendsSummary(entry.profile))),
      row('On your phone', null, el('span', { class: 'val' }, phoneStatus(entry, snapshot))), row('Source', null, el('span', { class: 'val' }, originNames[origin]))),
    el('div', { class: 'acts' }, btn('Duplicate', () => dirtyConfirm(() => createController(entry.profile, `${entry.profile.name} copy`))), btn('Export JSON…', () => exportProfile(entry.profile)),
      entry.editable && btn('Rename…', () => openSheet({ kind: 'rename', entryId: entry.profile.id }), { disabled: openedHere }),
      entry.editable && btn('Delete…', () => confirmSheet(`Delete “${entry.profile.name}”?`, 'It’s removed from this computer and can’t be undone. Export it first if you might want it back.', 'Delete', () => {
        perform('delete', { profileId: entry.profile.id, expectedProfileRevision: entry.revision, expectedActivationRevision: snapshot.activationRevision }, () => {
          if (editor.profile.id === entry.profile.id) { const next = activeEntry() ?? snapshot.profiles[0]; if (next) loadEntry(next); }
          notify('Controller deleted.');
        });
      }, { danger: true, profile: entry.profile }), { class: 'btn red', disabled: busy || state !== 'saved', title: state !== 'saved' ? 'Pick another controller for your phone first' : undefined })),
    state !== 'saved' && entry.editable && note('Your phone uses this controller. Pick another one before deleting it.'),
    !entry.editable && note(origin === 'builtin' ? 'Built-in controllers stay as they are. Edit makes your own copy.' : origin === 'account' ? 'From your Thumble account. Edits are saved as your own copy.' : 'This controller stays as it is. Edits are saved as your own copy.'));
}

/* ---------- Design ---------- */
function designPage() {
  const problems = layoutProblems(editor.profile, viewport), entry = currentEntry();
  const pillState = !entry && !editor.dirty ? ['', 'New', false] : editor.dirty ? ['', entry ? 'Edited' : 'New · not saved', false] : ['ok', 'Saved', true];
  return {
    toolbar: el('header', { class: 'ctool' }, el('h1', { class: 'fit' }, editor.profile.name), pill(pillState[1], pillState[0], pillState[2]),
      snapshot.simulated && el('span', { class: 'sim' }, 'SIMULATED'), el('span', { class: 'grow' }),
      btn(icon('undo'), () => { editor.undo(); render(); }, { class: 'btn ic', disabled: busy || !editor.past.length, 'aria-label': 'Undo', title: 'Undo (⌘/Ctrl Z)' }),
      btn(icon('redo'), () => { editor.redo(); render(); }, { class: 'btn ic', disabled: busy || !editor.future.length, 'aria-label': 'Redo', title: 'Redo (⌘/Ctrl Shift Z)' }),
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Mode' }, [['edit', 'Edit'], ['test', 'Test input']].map(([id, name]) =>
        el('button', { type: 'button', 'aria-pressed': String(mode === id), onClick: () => { mode = id; recording = false; if (id === 'test') editor.selected = null; render(); } }, name))),
      btn('New…', () => openSheet({ kind: 'new' })),
      btn('Save', () => save(), { class: 'btn pri', disabled: busy || !editor.dirty || problems.length > 0, title: problems.length ? 'Fix the layout problems first' : 'Save (⌘/Ctrl S)' })),
    content: [designLeft(problems), stage(problems), mode === 'test' ? testInspector() : el('aside', { class: 'insp', 'aria-label': 'Inspector' }, selectedControl() ? controlInspector(selectedControl(), problems) : profileInspector(problems))],
  };
}
const selectedControl = () => editor.profile.controls.find(c => c.id === editor.selected);
// Glyph for a control in the list, by what it is on the phone.
const glyphFor = (control, mapping) => control.type === 'stick' ? 'stk' : control.type === 'trigger' ? 'bar' : control.type === 'key' ? 'key' : control.type === 'mouse' ? 'mouse'
  : control.type === 'trackpad' ? 'pad' : ['up', 'down', 'left', 'right'].includes(mapping?.outputs[0]) ? 'dpad' : 'bt';
function designLeft(problems) {
  const bad = new Set(problems.flatMap(p => p.controls));
  const groups = new Map(groupOrder.map(g => [g, []]));
  for (const control of editor.profile.controls) groups.get(controlGroup(control, mappingOf(editor.profile, control.id))).push(control);
  const tile = ([type, title, kind]) => {
    const allowed = canAdd(editor.profile, type === 'dpad' ? 'button' : type) && mode === 'edit';
    return el('button', { type: 'button', disabled: !allowed || busy, title: allowed ? `Add a ${title.toLowerCase()}` : mode === 'test' ? 'Switch to Edit to add controls' : type === 'stick' || type === 'trigger' ? `Both ${type} outputs are already used` : 'This controller is full', onClick: () => add(type) },
      el('span', { class: `g ${kind}`, 'aria-hidden': 'true' }), el('span', { class: 'tl' }, title));
  };
  const full = ['stick', 'trigger'].filter(type => !canAdd(editor.profile, type));
  const usesKeys = editor.profile.controls.some(c => ['key', 'mouse', 'trackpad'].includes(c.type));
  return el('aside', { class: 'dleft', 'aria-label': 'Controls' },
    el('section', { class: 'dsec' }, el('span', { class: 'k' }, 'Add'),
      el('span', { class: 'sub2' }, 'Gamepad'),
      el('div', { class: 'palette' }, [['button', 'Button', 'bt'], ['dpad', 'D-pad', 'dpad'], ['stick', 'Stick', 'stk'], ['trigger', 'Trigger', 'bar']].map(tile)),
      mode === 'edit' && full.length > 0 && el('span', { class: 'hint' }, full.length === 2 ? 'Both sticks and both triggers are in use.' : `Both ${full[0]}s are in use.`),
      el('span', { class: 'sub2' }, 'Keys and mouse'),
      el('div', { class: 'palette' }, [['key', 'Key', 'key'], ['mouse', 'Mouse', 'mouse'], ['trackpad', 'Trackpad', 'pad']].map(tile))),
    el('section', { class: 'dsec grow' }, el('span', { class: 'k' }, `Controls · ${editor.profile.controls.length}`),
      el('div', { class: 'layers' }, [...groups].filter(([, items]) => items.length).map(([group, items]) => el('div', { class: 'lgroup', role: 'group', 'aria-label': group },
        el('span', { class: 'gh' }, group, el('span', {}, items.length)),
        items.map(control => {
          const mapping = mappingOf(editor.profile, control.id), name = controlName(control), sends = sendsLabel(mapping);
          return el('button', { type: 'button', class: 'layer', 'aria-pressed': String(editor.selected === control.id), 'data-key': `layer-${control.id}`, onClick: () => select(control.id) },
            el('span', { class: `g sm ${glyphFor(control, mapping)}`, 'aria-hidden': 'true' }), el('span', { class: 'nm' }, name),
            bad.has(control.id) ? el('span', { class: 'bd', 'aria-label': 'Has a problem' }) : sends && sends !== name && el('span', { class: 'out' }, sends));
        }))))),
    usesKeys && note('Keys, mouse buttons and trackpads need the latest Thumble on your phone.'));
}
function stage(problems) {
  const testing = mode === 'test', lit = testing ? litControls(editor.profile) : new Set();
  const reserved = [{ id: 'Menu', x: viewport.width - 44, y: 4, width: 44, height: 44 }];
  if (!editor.profile.controls.some(c => c.id === 'chat')) reserved.push({ id: 'Chat', x: viewport.width / 2 - 26, y: 4, width: 52, height: 44 });
  const pct = (n, of) => `${n / of * 100}%`;
  const canvas = el('div', { id: 'canvas', class: `canvas${testing ? ' testing' : ''}`, role: 'group', 'aria-label': `${editor.profile.name} layout`, tabIndex: 0, 'data-key': 'canvas', 'data-live-profile': testing ? editor.profile.id : undefined,
    style: { aspectRatio: `${viewport.width}/${viewport.height}`, containerType: 'inline-size' },
    onPointerdown: event => { if (event.target === event.currentTarget && !testing) select(null); } },
  el('div', { class: 'clip' }, !testing && reserved.map(r => el('span', { class: 'res', style: { left: pct(r.x, viewport.width), top: pct(r.y, viewport.height), width: pct(r.width, viewport.width), height: pct(r.height, viewport.height) } }, r.id.toUpperCase()))),
  editor.profile.controls.map(control => controlNode(control, problems, lit)),
  !testing && problems.map((p, i) => {
    const target = editor.profile.controls.find(c => c.id === p.controls.at(-1)); if (!target) return null;
    const f = controlBox(target, viewport);
    return el('span', { class: 'pin', 'aria-hidden': 'true', style: { left: `${(f.x + f.width) * 100}%`, top: `${f.y * 100}%` } }, i + 1);
  }));
  const fixAll = () => {
    let profile = editor.profile;
    for (let i = 0; i < 12; i++) {
      const next = layoutProblems(profile, viewport).map(p => suggestFix(profile, p, viewport)).find(Boolean);
      if (!next) break; profile = next.profile;
    }
    if (profile === editor.profile) return status('Thumble couldn’t fix these by itself. Move the controls marked in red.', true);
    edit(profile);
  };
  const sizes = [[844, 390], [852, 393], [874, 402], [932, 430], [780, 360]];
  return el('main', { class: 'stage', 'aria-label': 'Layout canvas' },
    el('div', { class: 'sbar' },
      el('span', { class: 'sgroup' }, icon('phone', 2),
        phoneViewport(snapshot) ? el('span', {}, `Your phone · ${viewport.width} × ${viewport.height} pt`) : el('select', { class: 'sel-in', 'aria-label': 'Phone screen size', onChange: e => { const [width, height] = e.target.value.split('x').map(Number); viewport = { width, height }; render(); } },
          sizes.map(([w, h]) => el('option', { value: `${w}x${h}`, selected: viewport.width === w && viewport.height === h || undefined }, `${w} × ${h} pt`)))),
      testing ? el('span', { class: 'sgroup' }, 'Press buttons on your phone. They light up here.')
        : problems.length ? el('span', { class: 'sgroup bad' }, icon('warn', 2.2), plural(problems.length, 'layout problem')) : el('span', { class: 'sgroup ok' }, icon('check', 2.6), 'Layout fits'),
      !testing && el('label', { class: 'sgroup' }, 'Touch areas', toggle(showAreas, v => { showAreas = v; render(); }, 'Show touch areas'))),
    !testing && problems.length > 0 && el('div', { class: 'banner bad', role: 'alert' }, ri('#C4271D', String(problems.length)),
      el('div', { class: 'rt', style: { flex: 1 } }, el('b', {}, `Fix ${plural(problems.length, 'problem')} before saving`), el('span', {}, problems.slice(0, 3).map(p => p.title).join(' · '))),
      btn('Fix automatically', fixAll), editor.selected && btn('Show all', () => select(null))),
    el('div', { class: 'stagebox' }, el('div', { class: 'device' }, canvas)));
}
function controlNode(control, problems, lit) {
  const mapping = mappingOf(editor.profile, control.id), kind = faceKind(control, mapping), f = controlBox(control, viewport), face = faceBox(control, kind, viewport);
  const testing = mode === 'test', selected = !testing && editor.selected === control.id, bad = !testing && problems.some(p => p.controls.includes(control.id));
  const output = mapping?.outputs[0], name = controlName(control);
  const textColor = control.color ? labelColor(control.color) : abxy[output] ?? undefined;
  const node = el('button', { type: 'button', class: `pad-control${showAreas && !testing ? ' areas' : ''}${selected ? ' selected' : ''}${bad ? ' bad' : ''}${lit.has(control.id) ? ' lit' : ''}`, 'data-id': control.id, 'data-cid': control.id, 'data-type': control.type, 'data-key': `control-${control.id}`,
    'aria-label': `${name}, ${typeNames[control.type]}, sends ${sendsLabel(mapping)}`, 'aria-pressed': String(selected), tabIndex: testing ? -1 : undefined,
    style: { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` },
    onPointerdown: event => { if (!testing) beginDrag(event, control.id); }, onKeydown: event => { if (!testing && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); select(control.id); } } },
  el('span', { class: 'face', style: { left: `${face.left}%`, top: `${face.top}%`, width: `${face.width}%`, height: `${face.height}%`, borderRadius: face.radius, fontSize: fontFor(kind, control), ...(control.color ? { background: control.color } : {}), ...(textColor ? { color: textColor } : {}) } },
    kind === 'stick' ? el('span', { class: 'knob' }) : name));
  if (selected) {
    node.append(...['nw', 'ne', 'sw', 'se'].map(corner => el('span', { class: `hd ${corner}`, 'data-corner': corner, 'aria-hidden': 'true' })),
      el('span', { class: 'sz', 'aria-hidden': 'true' }, sizeText(control)));
  }
  return node;
}
const sizeText = control => `${Math.round(control.frame.width * viewport.width)} × ${Math.round(control.frame.height * viewport.height)} pt`;
function beginDrag(event, id) {
  if (event.button !== 0 || dragging || busy) return;
  event.preventDefault();
  const corner = event.target.dataset?.corner;
  if (editor.selected !== id) { editor.selected = id; recording = false; render(); }
  const canvas = document.querySelector('#canvas'), node = canvas.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const bounds = canvas.getBoundingClientRect(), original = copy(editor.profile), startX = event.clientX, startY = event.clientY;
  let moved = false;
  dragging = true; node.setPointerCapture(event.pointerId);
  const guides = [el('span', { class: 'guide v', hidden: true }), el('span', { class: 'guide h', hidden: true })];
  canvas.append(...guides);
  const move = e => {
    if (e.pointerId !== event.pointerId) return;
    const dx = (e.clientX - startX) / bounds.width, dy = (e.clientY - startY) / bounds.height;
    if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
    moved = true;
    let profile;
    if (corner) { profile = resizeControl(original, id, corner, dx, dy, viewport); guides.forEach(g => { g.hidden = true; }); }
    else {
      profile = moveControl(original, id, dx, dy, false, viewport);
      if (!e.altKey) {
        const snapped = snapFrame(original, id, profile.controls.find(c => c.id === id).frame, viewport);
        profile = updateControl(profile, id, { frame: snapped.frame });
        guides[0].hidden = snapped.guides.x === null; guides[1].hidden = snapped.guides.y === null;
        if (snapped.guides.x !== null) guides[0].style.left = `${snapped.guides.x * 100}%`;
        if (snapped.guides.y !== null) guides[1].style.top = `${snapped.guides.y * 100}%`;
      } else guides.forEach(g => { g.hidden = true; });
    }
    const control = profile.controls.find(c => c.id === id), f = controlBox(control, viewport);
    Object.assign(node.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` });
    const face = faceBox(control, faceKind(control, mappingOf(profile, id)), viewport), faceNode = node.querySelector('.face');
    Object.assign(faceNode.style, { left: `${face.left}%`, top: `${face.top}%`, width: `${face.width}%`, height: `${face.height}%` });
    const badge = node.querySelector('.sz'); if (badge) badge.textContent = sizeText(control);
    editor.profile = profile;
  };
  const finish = commit => e => {
    if (e && e.pointerId !== event.pointerId) return;
    for (const [name, fn] of handlers) node.removeEventListener(name, fn);
    guides.forEach(g => g.remove());
    const next = editor.profile; editor.profile = original; dragging = false;
    if (commit && moved) edit(next); else render();
  };
  const handlers = [['pointermove', move], ['pointerup', finish(true)], ['pointercancel', finish(false)], ['lostpointercapture', finish(true)]];
  for (const [name, fn] of handlers) node.addEventListener(name, fn);
}

function problemList(problems) {
  if (!problems.length) return el('div', { class: 'callout ok' }, icon('check', 2.2), el('div', {}, el('b', {}, 'No layout problems'), 'Touch sizes, spacing and the reserved top areas are clear.'));
  return el('div', { class: 'issues' }, problems.map((problem, i) => {
    const fix = suggestFix(editor.profile, problem, viewport), target = problem.controls.at(-1);
    return el('div', { class: 'issue' }, el('span', { class: 'n' }, i + 1), el('div', {}, el('b', {}, problem.title), problem.detail && el('span', { class: 'note' }, problem.detail),
      el('span', { class: 'acts' }, fix && link(fix.label, () => edit(fix.profile)), target && link('Select', () => select(target)))));
  }));
}
function profileInspector(problems) {
  const entry = currentEntry(), state = entry ? profileState(entry, snapshot) : null;
  const counts = [['stick', 'Sticks'], ['button', 'Buttons'], ['trigger', 'Triggers'], ['key', 'Keys'], ['mouse', 'Mouse'], ['trackpad', 'Trackpads']]
    .map(([type, title]) => [title, editor.profile.controls.filter(c => c.type === type).length]).filter(([title, n]) => n || ['Sticks', 'Buttons', 'Triggers'].includes(title));
  // Short phone status for the overview; the Controllers page keeps the full wording.
  const [phoneText, phoneTone] = !entry ? ['Not saved yet', ''] : state === 'saved' ? ['Not on your phone', ''] : state === 'draft' ? ['Older version on phone', 'warn']
    : acknowledged(snapshot) ? ['On your phone', 'ok'] : snapshot.receiver?.connected ? ['Sending…', 'warn'] : ['Next time it connects', 'warn'];
  return [
    el('div', { class: 'field' }, el('label', { for: 'cname', class: 'k' }, 'Controller name'),
      el('input', { id: 'cname', class: 'sel-in title-in', value: editor.profile.name, maxlength: 80, 'data-key': 'name', onChange: e => edit({ ...editor.profile, name: e.target.value.slice(0, 80) }) })),
    el('div', { class: 'stats', style: { gridTemplateColumns: `repeat(${Math.min(counts.length, 3)}, minmax(0, 1fr))` } }, counts.map(([title, n]) => el('div', { class: 'stat' }, el('b', {}, String(n)), el('span', {}, title)))),
    el('div', { class: 'box' },
      fr('Phone', el('span', { class: 'v', title: entry ? phoneStatus(entry, snapshot) : undefined }, phoneTone ? pill(phoneText, phoneTone) : phoneText)),
      fr('Source', el('span', { class: 'v' }, entry ? originNames[originOf(entry)] : 'New')),
      fr('Layout', problems.length ? el('span', { class: 'v', style: { color: 'var(--bad)' } }, plural(problems.length, 'problem')) : el('span', { class: 'v okv' }, icon('check', 2.6), `Fits ${viewport.width} × ${viewport.height}`))),
    entry && !editor.dirty && state === 'saved' && btn('Use on phone', () => activate(entry), { class: 'btn pri', disabled: busy }),
    problems.length > 0 && problemList(problems),
    el('div', { class: 'empty' }, el('span', { class: 'g bt', 'aria-hidden': 'true' }),
      el('div', {}, el('b', {}, 'Select a control'), 'Click one on the phone or in the list to change what it sends, its label, size and color.')),
    el('details', { class: 'rules' }, el('summary', {}, 'What the layout check looks for'),
      note('Touch areas at least 48 pt, sticks 96 pt. Touch areas can’t overlap. The Chat and Thumble menu buttons at the top stay clear.')),
    el('div', { class: 'acts' }, btn(editor.dirty ? 'Export draft…' : 'Export JSON…', () => exportProfile(editor.profile), { disabled: busy }))];
}
function controlInspector(control, problems) {
  const profile = editor.profile, mapping = mappingOf(profile, control.id), output = mapping.outputs[0], id = control.id;
  const mine = problems.filter(p => p.controls.includes(id));
  const sections = [el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, el('span', { class: 'k' }, `Selected · ${typeNames[control.type]}`), el('b', { style: { fontSize: '17px', fontWeight: 600 } }, controlName(control)))];
  if (mine.length) sections.push(problemList(mine));
  const field = (label, forId, ...content) => el('div', { class: 'field' }, el(forId ? 'label' : 'span', forId ? { for: forId } : { class: 'k' }, label), ...content);
  const choose = (label, options, current, pick) => field(label, `out-${id}`, el('select', { id: `out-${id}`, class: 'sel-in', 'data-key': 'output', onChange: e => tryEdit(() => pick(e.target.value)) },
    options.map(([value, title]) => el('option', { value, selected: value === current || undefined }, title))));
  if (control.type === 'stick') sections.push(choose('Sends', [['lx', 'Left stick (Move)'], ['rx', 'Right stick (Look)']], output, v => setOutput(profile, id, v)));
  else if (control.type === 'trigger') sections.push(choose('Sends', [['lt', 'Left trigger'], ['rt', 'Right trigger']], output, v => setOutput(profile, id, v)));
  else if (control.type === 'mouse') sections.push(choose('Sends', [['mouse:left', 'Left click'], ['mouse:right', 'Right click'], ['mouse:middle', 'Middle click']], output, v => setOutput(profile, id, v)));
  else if (control.type === 'trackpad') sections.push(field('Sends', null, note('One finger moves the pointer. Two fingers scroll. Hold a mouse button while moving to drag.')));
  else if (control.type === 'button') sections.push(choose('Sends', outputs('button').map(o => [o, `Gamepad ${outputNames[o] ?? o}`]), output, v => setOutput(profile, id, v)));
  else if (control.type === 'key') {
    const mods = [['key:ShiftLeft', 'Shift'], ['key:ControlLeft', 'Ctrl'], ['key:AltLeft', isMac() ? 'Option' : 'Alt'], ['key:MetaLeft', isMac() ? 'Cmd' : 'Win']];
    const isMod = o => /^key:(Control|Shift|Alt|Meta)/.test(o);
    const base = mapping.outputs.filter(o => !isMod(o));
    sections.push(field('Key', null,
      el('button', { type: 'button', class: `recorder${recording ? ' on' : ''}`, 'data-key': 'record', 'aria-label': recording ? 'Recording. Press a shortcut, or Escape to cancel.' : `Shortcut ${keyChordLabel(mapping.outputs)}. Click to record a new one.`, onClick: () => { recording = !recording; render(); } },
        el('span', {}, recording ? 'Press a key… (Esc cancels)' : 'Click to record'), keyChordLabel(mapping.outputs).split('+').map(part => el('kbd', {}, part.trim()))),
      el('select', { class: 'sel-in', 'aria-label': 'Key', 'data-key': 'base-key', onChange: e => tryEdit(() => setChord(profile, id, [...mapping.outputs.filter(isMod), e.target.value])) },
        outputs('key').filter(o => !isMod(o)).map(o => el('option', { value: o, selected: o === base[0] || undefined }, outputNames[o] ?? o))),
      el('span', { class: 'note' }, snapshot.keysAccess === false ? 'Keys need keyboard access. Allow it on the Games page.' : 'Keys go to the app in front.')));
    sections.push(field('Hold with', null, el('div', { class: 'chips', role: 'group', 'aria-label': 'Hold with' },
      el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!mapping.outputs.some(isMod)), onClick: () => tryEdit(() => setChord(profile, id, base.length ? base : ['key:Space'])) }, 'None'),
      mods.map(([key, title]) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(mapping.outputs.includes(key)), onClick: () => {
        const next = mapping.outputs.includes(key) ? mapping.outputs.filter(o => o !== key) : [key, ...mapping.outputs];
        tryEdit(() => setChord(profile, id, next.length ? next : ['key:Space']));
      } }, title)))));
  }
  if (control.type === 'stick' || control.type === 'trackpad') {
    const range = (label, key, min, max, step, fallback, format) => {
      const value = mapping[key] ?? fallback;
      return fr(label, el('input', { type: 'range', min, max, step, value, 'aria-label': label, 'data-key': key, onInput: e => { e.target.nextSibling.textContent = format(Number(e.target.value)); }, onChange: e => tryEdit(() => setOutput(profile, id, output, { [key]: Number(e.target.value) })) }), el('span', { class: 'num' }, format(value)));
    };
    sections.push(field('Feel', null, control.type === 'stick' ? el('div', { class: 'box' }, range('Deadzone', 'deadzone', 0, .5, .01, .1, v => `${Math.round(v * 100)}%`), range('Sensitivity', 'sensitivity', .1, 3, .05, 1, v => `${v.toFixed(2)}×`),
      fr('Invert left/right', toggle(mapping.invertX, v => tryEdit(() => setOutput(profile, id, output, { invertX: v })), 'Invert left/right')),
      fr('Invert up/down', toggle(mapping.invertY, v => tryEdit(() => setOutput(profile, id, output, { invertY: v })), 'Invert up/down')))
      : el('div', { class: 'box' }, range('Pointer speed', 'sensitivity', .1, 3, .05, 1, v => `${v.toFixed(2)}×`))));
  }
  sections.push(field('Label', `lbl-${id}`, el('input', { id: `lbl-${id}`, class: 'sel-in', value: control.customLabel ?? control.label, maxlength: 80, 'data-key': 'label', onChange: e => {
    const label = e.target.value.trim().slice(0, 80);
    tryEdit(() => label ? updateControl(profile, id, { label, customLabel: label }) : withoutProp(updateControl(profile, id, { label: sendsLabel(mapping) || control.label }), id, 'customLabel'));
  } })));
  // Size scales the control around its center, keeping its proportions.
  const w = control.frame.width * viewport.width, h = control.frame.height * viewport.height, side = Math.round(Math.max(w, h));
  sections.push(field(`Size · ${Math.round(w)} × ${Math.round(h)} pt`, `size-${id}`, el('input', { id: `size-${id}`, type: 'range', min: 40, max: 200, step: 2, value: side, 'data-key': 'size', onChange: e => {
    const scale = Number(e.target.value) / side, f = control.frame;
    const width = Math.min(1, f.width * scale), height = Math.min(1, f.height * scale);
    const frame = { width, height, x: Math.min(Math.max(0, f.x + (f.width - width) / 2), 1 - width), y: Math.min(Math.max(0, f.y + (f.height - height) / 2), 1 - height) };
    tryEdit(() => updateControl(profile, id, { frame }));
  } })));
  const num = (label, key) => {
    const dim = key === 'x' ? 'width' : 'height';
    return field(label, `pos-${key}`, el('input', { id: `pos-${key}`, class: 'sel-in', value: Math.round(control.frame[key] * viewport[dim]), inputmode: 'numeric', 'aria-label': `${label} in points`, 'data-key': `frame-${key}`, onChange: e => {
      const n = Number(e.target.value); if (!Number.isFinite(n)) return render();
      const frame = { ...control.frame, [key]: Math.max(0, n) / viewport[dim] };
      frame.x = Math.min(Math.max(0, frame.x), 1 - frame.width); frame.y = Math.min(Math.max(0, frame.y), 1 - frame.height);
      tryEdit(() => updateControl(profile, id, { frame }));
    } }));
  };
  sections.push(el('div', { class: 'fields2' }, num('X', 'x'), num('Y', 'y')),
    field('Color', null, el('div', { class: 'acts' }, el('input', { type: 'color', value: control.color ?? '#3a3a3c', 'aria-label': 'Color', 'data-key': 'color', onChange: e => tryEdit(() => updateControl(profile, id, { color: e.target.value })) }),
      control.color && link('Default', () => tryEdit(() => withoutProp(profile, id, 'color'))))),
    note('Drag on the phone to move, drag a corner to resize. Arrow keys nudge by 1 pt, Shift by 10. Delete removes.'),
    el('div', { class: 'acts' }, btn('Remove control', () => remove(id), { class: 'btn red', disabled: profile.controls.length <= 1 })));
  return sections;
}
function testInspector() {
  const onPhone = snapshot.active?.profile.id === editor.profile.id || !snapshot.active && editor.profile.id === defaultProfile.id;
  const entry = currentEntry();
  return el('aside', { class: 'insp', 'aria-label': 'Test input' },
    el('div', { class: 'field' }, el('span', { class: 'k' }, 'Test input'),
      el('p', { style: { fontSize: '13px' } }, 'Press buttons on your phone. Each one lights up here and shows what it sends.')),
    !phoneOnline() ? el('div', { class: 'callout warn' }, el('div', {}, el('b', {}, 'Your phone isn’t connected'), 'Open Thumble on your phone on the same Wi-Fi to test.'))
      : !onPhone && el('div', { class: 'callout info' }, el('div', {}, el('b', {}, `Your phone uses “${snapshot.active?.profile.name ?? defaultProfile.name}”`), 'Use this controller on your phone to test it here.',
        entry && !editor.dirty && el('div', { style: { marginTop: '8px' } }, btn('Use on phone', () => activate(entry), { class: 'btn pri', disabled: busy })))),
    el('div', { class: 'group' }, row('Last pressed', null, el('span', { class: 'val', 'data-live': 'pressed' }, liveText('pressed'))),
      row('Sends', null, el('span', { class: 'val', 'data-live': 'sends' }, liveText('sends'))), row('Latency', null, el('span', { class: 'val' }, 'Measured on the phone'))),
    note(editor.dirty ? 'Testing uses the saved layout on your phone. Save first to test your edits.' : 'Keys and mouse buttons are sent to the app in front and aren’t shown here.'));
}

/* ---------- Games ---------- */
function gamesPage() {
  const settings = snapshot.settings ?? {}, folder = settings.wowPaths?.[0], keysAccess = snapshot.keysAccess, sharing = snapshot.sharing?.active;
  const keyed = snapshot.profiles.filter(e => e.profile.mappings.some(m => /^(key|mouse):|^pointer$/.test(m.outputs[0])));
  const items = [
    ['wow', 'World of Warcraft', folder ? 'Spell names on your buttons' : 'Game folder not chosen', !folder ? ['warn', 'Set up'] : settings.syncEnabled ? ['ok', 'On'] : ['', 'Off'], '#8A5A12', 'shield'],
    ['keys', 'Keyboard and mouse games', 'Buttons that press keys or click', keysAccess === false ? ['warn', 'Needs your OK'] : keysAccess ? ['ok', 'Allowed'] : ['', 'Ready'], '#0A64D8', 'keys'],
    chatgptPairing() && ['gpt', 'ChatGPT', 'Show your pairing code in chat', sharing ? ['ok', 'Sharing'] : ['', 'Off'], '#1D1D1F', 'chat'],
  ].filter(Boolean);
  if (game === 'gpt' && !chatgptPairing()) game = 'wow';
  const detail = [];
  if (game === 'wow') {
    detail.push(!folder && el('div', { class: 'banner warn' }, el('div', { class: 'rt', style: { flex: 1 } }, el('b', {}, 'Choose your World of Warcraft folder'),
      el('span', {}, 'Choose the folder that holds the game (it contains a WTF folder). Everything else in Thumble works without it.')), btn('Choose folder…', () => perform('choose-wow-folder'), { class: 'btn pri', disabled: busy })),
    el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, el('p', { class: 'h2' }, 'World of Warcraft · spell labels'),
      el('p', { class: 'sub' }, 'With ConsolePort, Thumble reads your bindings so each button on your phone shows the spell it casts. WoW: Forever has built-in gamepad support and doesn’t need this.')),
    el('div', { class: 'group' }, row('Game folder', folder ?? 'Not chosen yet', pill(folder ? 'Chosen' : 'Not chosen', folder ? 'ok' : 'warn'), btn(folder ? 'Change…' : 'Choose…', () => perform('choose-wow-folder'), { disabled: busy })),
      row('Sync spell labels', 'Updates after each /reload in game', toggle(settings.syncEnabled, v => perform('settings', { syncEnabled: v }), 'Sync spell labels', { disabled: busy })),
      row('Last sync', null, el('span', { class: 'val' }, settings.syncEnabled ? snapshot.sync?.detail ?? 'Waiting for /reload' : 'Sync off'))),
    el('ol', { class: 'steps' }, el('li', {}, el('i', {}, '1'), el('span', {}, 'Install ConsolePort and bind your spells there.')),
      el('li', {}, el('i', {}, '2'), el('span', {}, 'Type ', el('b', {}, '/reload'), ' in game.')), el('li', {}, el('i', {}, '3'), el('span', {}, 'Spell names appear on your phone’s buttons.'))));
  } else if (game === 'keys') {
    detail.push(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, el('p', { class: 'h2' }, 'Keyboard and mouse games'),
      el('p', { class: 'sub' }, 'For games without controller support, a button can press a key or click instead. Add a Key or Mouse control in Design.')),
    el('div', { class: 'group' },
      row('Keyboard and pointer access', keysAccess === false ? 'Needed before a button can press a key' : isMac() ? 'macOS lets Thumble press keys for you' : 'Keys go to the app in front',
        keysAccess !== undefined && pill(keysAccess ? 'Allowed' : 'Needs your OK', keysAccess ? 'ok' : 'warn'), keysAccess === false && btn('Open System Settings', () => perform('setup-driver'), { class: 'btn pri' })),
      row('Controllers that use keys', keyed.length ? keyed.map(e => e.profile.name).join(' · ') : 'None yet', btn(keyed.length ? 'Show' : 'Make one', () => { if (keyed.length) { libraryId = keyed[0].profile.id; go('controllers'); } else openSheet({ kind: 'new' }); }))),
    el('p', { class: 'sub' }, 'Thumble only sends the keys you place. It never runs scripts or macros.'));
  } else {
    const ends = snapshot.sharing?.endsAt, left = ends ? Math.max(0, Math.round((ends - Date.now()) / 1000)) : null;
    detail.push(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, el('p', { class: 'h2' }, 'Pair through ChatGPT'),
      el('p', { class: 'sub' }, 'Ask ChatGPT to show your pairing code. Sharing lasts ten minutes; gameplay never leaves your network.')),
    el('div', { class: 'group' }, row('Sharing', sharing ? (left == null ? 'Finish signing in to start sharing' : 'Your code is shared through your Thumble account') : 'Uses your Thumble account',
      sharing && pill('On', 'ok'), btn(sharing ? 'Stop sharing' : 'Start sharing', () => perform(sharing ? 'stop-chatgpt' : 'pair-chatgpt'), { class: sharing ? 'btn' : 'btn pri', disabled: busy }))),
    sharing && left != null && el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, el('div', { class: 'bar ink' }, el('i', { style: { width: `${Math.min(100, left / 6)}%` } })),
      el('span', { class: 'sub', style: { fontVariantNumeric: 'tabular-nums' } }, `Sharing ends in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`)),
    sharing && el('ol', { class: 'steps' }, el('li', {}, el('i', {}, '1'), el('span', {}, 'In ChatGPT, ask: ', el('b', {}, '“Show my Thumble pairing code.”'))),
      el('li', {}, el('i', {}, '2'), el('span', {}, 'On your phone, tap ', el('b', {}, isMac() ? 'Connect Mac' : 'Connect computer'), ' and scan it.')), el('li', {}, el('i', {}, '3'), el('span', {}, 'Sharing stops by itself after ten minutes.'))));
  }
  return {
    toolbar: toolbar('Games'),
    content: el('div', { class: 'cbody' },
      el('section', { class: 'card', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '18px', padding: '18px' } },
        el('span', { class: 'ri', style: { width: '44px', height: '44px', borderRadius: '12px' } }, icon('gamepad', 1.8)),
        el('div', { style: { flex: 1, minWidth: '260px', display: 'flex', flexDirection: 'column', gap: '3px' } }, el('p', { class: 'h2' }, 'Any game that supports a controller works now'),
          el('p', { class: 'sub' }, 'Games see a standard Xbox controller, so there’s nothing to install per game. If a game ignores it, turn on controller input in that game’s settings.'))),
      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' } },
        el('section', { style: { flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: '10px' }, 'aria-labelledby': 'extras-h' },
          el('div', { class: 'sec-h' }, el('h2', { id: 'extras-h' }, 'Extras for specific games')),
          el('div', { class: 'group' }, items.map(([id, name, sub, [tone, text], color, glyphName]) => el('button', { type: 'button', class: 'row', 'aria-pressed': String(game === id), onClick: () => { game = id; render(); } },
            ri(color, icon(glyphName, 2)), el('span', { class: 'rt' }, el('b', {}, name), el('span', {}, sub)), pill(text, tone, false))))),
        el('section', { class: 'card', style: { flex: '2 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '14px', padding: '18px' } }, detail))),
  };
}

/* ---------- sheets ---------- */
function sheetView() {
  const view = { conflict: conflictSheet, new: newSheet, rename: renameSheet, unsaved: unsavedSheet, pair: pairSheet }[sheet.kind]?.() ?? confirmView();
  return el('div', { class: 'scrim', onPointerdown: e => { if (e.target === e.currentTarget && sheet.kind !== 'conflict') closeSheet(); } }, view);
}
const dialog = (labelId, children, { wide = false, alert = false, width } = {}) => el('section', { class: `sheet${wide ? ' wide' : ''}`, role: alert ? 'alertdialog' : 'dialog', 'aria-modal': 'true', 'aria-labelledby': labelId, style: width ? { width } : undefined }, children);
function confirmView() {
  return dialog('confirm-h', [el('div', { style: { display: 'flex', gap: '14px', alignItems: 'flex-start' } },
    sheet.profile && el('div', { style: { width: '96px', flex: 'none' } }, phoneView(sheet.profile)),
    el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, el('h2', { id: 'confirm-h' }, sheet.title), el('p', { class: 'sub' }, sheet.detail))),
  el('div', { class: 'acts' }, btn('Cancel', closeSheet, { 'data-autofocus': true }), btn(sheet.confirm, () => { const action = sheet.action; sheet = null; action(); render(); }, { class: `btn ${sheet.danger ? 'danger' : 'pri'}` }))],
  { alert: true, width: '400px' });
}
function unsavedSheet() {
  const next = sheet.next;
  return dialog('uns-h', [el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, el('h2', { id: 'uns-h' }, `Save changes to “${editor.profile.name}”?`),
    el('p', { class: 'sub' }, 'You’re leaving Design. Your changes will be lost if you don’t save them.')),
  el('div', { class: 'acts split' }, btn('Don’t Save', () => {
    sheet = null;
    const entry = currentEntry();
    if (entry) loadEntry(entry); else { const fallback = activeEntry() ?? snapshot.profiles[0]; if (fallback) loadEntry(fallback); }
    next();
  }), el('span', { class: 'acts' }, btn('Cancel', closeSheet), btn('Save', () => { sheet = null; save(next); }, { class: 'btn pri', 'data-autofocus': true, disabled: layoutProblems(editor.profile, viewport).length > 0 })))],
  { alert: true, width: '400px' });
}
function pairSheet() {
  return dialog('pair-h', [el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, el('h2', { id: 'pair-h' }, 'Pair a phone'),
    el('p', { class: 'sub' }, `Open Thumble on the phone, tap ${isMac() ? 'Connect Mac' : 'Connect computer'} and scan this code. A phone you paired before reconnects on its own.`)),
  el('div', { style: { display: 'flex', justifyContent: 'center' } }, pairCode()),
  pairActions(),
  el('div', { class: 'acts' }, btn('New code', () => perform('new-code')), btn('Done', closeSheet, { class: 'btn pri', 'data-autofocus': true }))]);
}
function conflictSheet() {
  const entry = currentEntry();
  if (!entry) { sheet = null; return ''; }
  const changed = new Set(editor.profile.controls.filter(c => { const other = entry.profile.controls.find(o => o.id === c.id); return !other || signature(other) !== signature(c); }).map(c => c.id));
  const theirs = new Set(entry.profile.controls.filter(c => { const mine = editor.saved?.controls.find(o => o.id === c.id); return !mine || signature(mine) !== signature(c); }).map(c => c.id));
  return dialog('conflict-h', [el('div', {}, el('h2', { id: 'conflict-h' }, 'This controller changed somewhere else'),
    el('p', { class: 'sub', style: { marginTop: '6px' } }, `You edited revision ${editor.revision} here while your phone or another app saved revision ${entry.revision}. Saving now would overwrite those changes, so choose what to keep. Nothing is lost until you do.`)),
  el('div', { class: 'pair2' }, el('div', { class: 'box' }, phoneView(editor.profile, { lit: changed }), el('div', {}, el('b', {}, 'Your draft on this computer'), note(`Based on revision ${editor.revision} · ${plural(changed.size, 'changed control')}`))),
    el('div', { class: 'box' }, phoneView(entry.profile, { lit: theirs }), el('div', {}, el('b', {}, `Revision ${entry.revision}`), note(`Saved elsewhere · ${theirs.size ? plural(theirs.size, 'changed control') : 'name or settings changed'}`)))),
  el('div', { class: 'acts' }, link('Export my draft…', () => exportProfile(editor.profile), { style: { marginRight: 'auto' } }),
    btn('Open the newer version', () => { loadEntry(entry); sheet = null; notify(`Opened revision ${entry.revision}.`); render(); }),
    btn('Save mine as a copy', () => {
      const next = newProfile(uid('desktop'), editor.profile); next.name = editor.profile.name.endsWith(' copy') ? editor.profile.name : `${editor.profile.name} copy`.slice(0, 80);
      editor.profile = next; editor.revision = 0; persist();
    }, { class: 'btn pri', 'data-autofocus': true }))], { wide: true });
}
function newSheet() {
  sheet.template ??= 0; sheet.name ??= 'My controller';
  const yours = snapshot.profiles.filter(e => e.editable).slice(0, 2).map(e => [e.profile, `Copy “${e.profile.name}”`, 'From your controllers']);
  const templates = [...builtInProfiles.map(p => [p, p.name, plural(p.controls.length, 'control')]), [desktopProfile, 'Keyboard and mouse', 'Keys, clicks and a trackpad'], ...yours];
  const name = el('input', { id: 'nm', class: 'sel-in', value: sheet.name, maxlength: 80, onInput: e => { sheet.name = e.target.value; }, onKeydown: e => { if (e.key === 'Enter') create(); } });
  function create() { const [profile] = templates[sheet.template]; const chosen = sheet.name.trim() || profile.name; sheet = null; dirtyConfirm(() => createController(profile, chosen)); }
  return dialog('new-h', [el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, el('h2', { id: 'new-h' }, 'New controller'), el('p', { class: 'sub' }, 'Pick a starting point. You can change everything after.')),
    el('div', { class: 'tpls', role: 'radiogroup', 'aria-label': 'Starting point' }, templates.map(([profile, title, sub], i) => el('button', { type: 'button', class: 'lcard', role: 'radio', 'aria-checked': String(i === sheet.template), 'aria-pressed': String(i === sheet.template), onClick: () => { sheet.template = i; render(); } },
      phoneView(profile), el('div', { class: 'ct' }, el('div', {}, el('b', {}, title), el('span', {}, sub)))))),
    el('div', { class: 'field' }, el('label', { for: 'nm' }, 'Name'), name),
    el('div', { class: 'acts' }, btn('Cancel', closeSheet), btn('Create', create, { class: 'btn pri', 'data-autofocus': true }))], { wide: true });
}
function renameSheet() {
  const entry = snapshot.profiles.find(e => e.profile.id === sheet.entryId);
  if (!entry) { sheet = null; return ''; }
  const input = el('input', { class: 'sel-in', value: entry.profile.name, maxlength: 80, 'aria-label': 'Controller name', 'data-autofocus': true, onKeydown: e => { if (e.key === 'Enter') submit(); } });
  function submit() {
    const name = input.value.trim().slice(0, 80); if (!name || name === entry.profile.name) return closeSheet();
    sheet = null;
    perform('save', { profile: { ...copy(entry.profile), name }, expectedProfileRevision: entry.revision, viewport }, () => {
      const next = snapshot.profiles.find(e => e.profile.id === entry.profile.id);
      if (editor.profile.id === entry.profile.id && next) loadEntry(next, true);
      notify('Controller renamed.');
    });
  }
  return dialog('rename-h', [el('h2', { id: 'rename-h' }, 'Rename controller'), input, el('div', { class: 'acts' }, btn('Cancel', closeSheet), btn('Rename', submit, { class: 'btn pri' }))]);
}

/* ---------- keyboard ---------- */
document.addEventListener('keydown', event => {
  if (recording && page === 'design' && editor?.selected) {
    if (event.key === 'Tab') return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { recording = false; return render(); }
    if (/^(Control|Shift|Alt|Meta)/.test(event.code)) return;
    const key = `key:${event.code}`;
    if (!outputs('key').includes(key)) return status('That key isn’t supported. Choose another.', true);
    const chord = [event.shiftKey && 'key:ShiftLeft', event.ctrlKey && 'key:ControlLeft', event.altKey && 'key:AltLeft', event.metaKey && 'key:MetaLeft', key].filter(Boolean);
    recording = false;
    return tryEdit(() => setChord(editor.profile, editor.selected, [...new Set(chord)]));
  }
  if (sheet) {
    if (event.key === 'Escape' && sheet.kind !== 'conflict') closeSheet();
    if (event.key === 'Tab') {
      const items = [...root.querySelectorAll('.sheet button:not(:disabled), .sheet input')];
      const index = items.indexOf(document.activeElement);
      event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    }
    return;
  }
  if (busy || page !== 'design' || !editor) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(event.target.tagName);
  const mod = event.metaKey || event.ctrlKey;
  if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); if (editor.dirty) save(); return; }
  if (typing || mode === 'test') return;
  if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? editor.redo() : editor.undo(); return render(); }
  if (!editor.selected) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault(); const n = event.shiftKey ? 10 : 1;
    edit(moveControl(editor.profile, editor.selected, event.key === 'ArrowLeft' ? -n / viewport.width : event.key === 'ArrowRight' ? n / viewport.width : 0, event.key === 'ArrowUp' ? -n / viewport.height : event.key === 'ArrowDown' ? n / viewport.height : 0, event.altKey, viewport));
  } else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(editor.selected); }
  else if (event.key === 'Escape') select(null);
});
window.addEventListener('beforeunload', event => { if (editor?.dirty) { event.preventDefault(); event.returnValue = ''; } });

/* ---------- receiver polling ---------- */
// Live input changes many times a second; everything else rarely. Compare without it so
// a held button only repaints the lit faces, never the page under the pointer.
const stableSignature = value => signature({ ...value, input: undefined, phone: value.phone && { ...value.phone, lastInputMs: undefined },
  pairing: value.pairing && { png: value.pairing.png, expiresAt: value.pairing.expiresAt } });
let lastSignature = '', timer = null;
const liveVisible = () => phoneOnline() && (page === 'home' || page === 'controllers' || page === 'design' && mode === 'test');
async function refresh() {
  clearTimeout(timer);
  timer = setTimeout(refresh, snapshot && liveVisible() ? 150 : 1500);
  if (busy || dragging || (document.hidden && snapshot)) return;
  const epoch = mutationEpoch;
  try {
    const next = await request('snapshot');
    if (epoch !== mutationEpoch || busy || dragging) return;
    snapshot = next;
    viewport = phoneViewport(next) ?? viewport;
    if (!editor) {
      const active = activeEntry() ?? snapshot.profiles[0];
      editor = new Editor(active?.profile ?? defaultProfile, active?.revision ?? 0);
      lastSignature = stableSignature(next); return render();
    }
    if (sending && !isSending(sending.id)) { const name = snapshot.profiles.find(e => e.profile.id === sending.id)?.profile.name; sending = null; notify(`Your phone confirmed “${name}”. Resume on your phone to play.`); }
    const entry = currentEntry();
    if (entry && editor.revision && entry.revision !== editor.revision) {
      if (!editor.dirty) { loadEntry(entry, true); notify(`Updated to revision ${entry.revision}, saved elsewhere.`); }
      else if (conflictSeen !== entry.revision && !sheet) openConflict(entry);
    }
    const sig = stableSignature(next);
    const editing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || recording;
    if (sig !== lastSignature && !editing) render();
    else updateLive();
    lastSignature = sig;
  } catch (error) {
    if (!snapshot || !editor) root.replaceChildren(el('main', { class: 'cbody' }, el('h1', { class: 'h1' }, 'Thumble couldn’t open'), el('p', { class: 'note' }, error.message), el('div', {}, btn('Try again', refresh, { class: 'btn pri' }))));
    else status(error.message, true);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && snapshot) refresh(); });
// A Qt channel script is loaded by bridge-bootstrap. Wait for its load event
// without masking a missing production bridge behind simulated data.
if (window.qt?.webChannelTransport && !window.QWebChannel) {
  const channelScript = [...document.scripts].find(script => script.src.startsWith('qrc:'));
  channelScript?.addEventListener('load', refresh, { once: true });
  channelScript?.addEventListener('error', () => status('The native connection bridge could not load.', true), { once: true });
} else void refresh();
