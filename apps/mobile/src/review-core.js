// When Thumble asks for a store rating. The store's own sheet is the only UI: no
// question before it, no "enjoying Thumble?" screen, nothing offered in return.
//
// The moment is a break the player takes after real play: they open the Thumble
// menu, which has already released every input. Never on launch, on return to the
// app, during play, or when the menu was opened because something went wrong.
const minute = 60_000;
const day = 24 * 60 * minute;
export const REVIEW_RULES = { playDays: 2, activeMinutes: 10, cooldown: 120 * day, delay: 1000 };

const empty = () => ({ playDays: 0, lastPlayDay: '', requestedVersion: '', requestedAt: 0 });
export function normalizeReview(value) {
  const result = empty();
  if (!value || typeof value !== 'object') return result;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.lastPlayDay) && Number.isSafeInteger(value.playDays) && value.playDays > 0) {
    result.lastPlayDay = value.lastPlayDay;
    result.playDays = Math.min(value.playDays, REVIEW_RULES.playDays);
  }
  if (typeof value.requestedVersion === 'string') result.requestedVersion = value.requestedVersion.slice(0, 40);
  if (Number.isFinite(value.requestedAt) && value.requestedAt > 0) result.requestedAt = value.requestedAt;
  return result;
}
export const reviewEligible = (state, activeMinutes, version, now) => state.playDays >= REVIEW_RULES.playDays
  && activeMinutes >= REVIEW_RULES.activeMinutes && state.requestedVersion !== version
  && (!state.requestedAt || now - state.requestedAt >= REVIEW_RULES.cooldown);

const localDay = now => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/**
 * @param {{ storage: { read: () => Promise<string | null>, write: (json: string) => Promise<void> },
 *   version: string, available: () => Promise<boolean>, request: () => Promise<void>, clear: () => boolean,
 *   now?: () => number, timers?: { setTimeout: Function, clearTimeout: Function } }} options
 */
export function createReviewPrompt({ storage, version, available, request, clear, now = Date.now, timers = globalThis }) {
  /** @type {any} Unknown until read; a failed read asks nobody rather than asking twice. */
  let state = null;
  let activeMinutes = 0, lastMinute = -1;
  const loading = storage.read().then(json => { state = normalizeReview(json ? JSON.parse(json) : null); }).catch(() => {});
  async function save(next) { await storage.write(JSON.stringify(next)); state = next; }
  return {
    loaded: () => loading,
    snapshot: () => ({ ...state, activeMinutes }),
    /** Input the computer accepted. Runs on every touch, so it only does work once a minute. */
    played() {
      const time = now(), current = Math.floor(time / minute);
      if (current === lastMinute) return;
      lastMinute = current;
      activeMinutes++;
      if (!state) return;
      const today = localDay(time);
      // A clock moved back never counts a day twice.
      if (state.playDays < REVIEW_RULES.playDays && today > state.lastPlayDay) {
        void save({ ...state, playDays: state.playDays + 1, lastPlayDay: today }).catch(() => {});
      }
    },
    /** Leaving the app ends the session: what was played before never earns a request later. */
    left() { activeMinutes = 0; lastMinute = -1; },
    /** The player opened the menu. Returns a cancel for when it closes or moves on within the delay. */
    paused() {
      if (!state || !clear() || !reviewEligible(state, activeMinutes, version, now())) return () => {};
      let open = true;
      const timer = timers.setTimeout(async () => {
        try {
          if (!await available() || !open || !clear() || !reviewEligible(state, activeMinutes, version, now())) return;
          // Saved first: if this can't be remembered, don't ask.
          await save({ ...state, requestedVersion: version, requestedAt: now() });
          await request();
        } catch { /* The stores decide whether anything is shown; there is nothing to tell the player. */ }
      }, REVIEW_RULES.delay);
      return () => { open = false; timers.clearTimeout(timer); };
    },
  };
}
