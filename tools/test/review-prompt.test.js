import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_RULES, createReviewPrompt, normalizeReview } from '../../apps/mobile/src/review-core.js';

const start = new Date(2026, 5, 1, 12).getTime();
const minute = 60_000, day = 24 * 60 * minute;
const settle = () => new Promise(resolve => setImmediate(resolve));

async function harness({ version = '1.0.0', saved = null, time = start } = {}) {
  const h = { time, saved, requests: 0, clear: true, available: true, failWrites: false, pending: null };
  h.prompt = createReviewPrompt({
    version, now: () => h.time,
    storage: {
      read: async () => { if (h.saved === 'broken') throw Error('locked'); return h.saved; },
      write: async json => { if (h.failWrites) throw Error('full'); h.saved = json; },
    },
    available: async () => h.available, clear: () => h.clear,
    request: async () => { h.requests++; },
    timers: { setTimeout: fn => { h.pending = fn; return 1; }, clearTimeout: () => { h.pending = null; } },
  });
  h.play = minutes => { for (let i = 0; i < minutes; i++) { h.prompt.played(); h.prompt.played(); h.time += minute; } };
  h.pause = async () => { const cancel = h.prompt.paused(); await h.pending?.(); h.pending = null; await settle(); return cancel; };
  await h.prompt.loaded();
  return h;
}
/** A player on their second day, ten minutes in. */
async function ready(options) {
  const h = await harness(options);
  h.play(1); await settle();
  h.prompt.left(); h.time += day;
  h.play(REVIEW_RULES.activeMinutes); await settle();
  return h;
}

test('asks when a player pauses after real play on a second day', async () => {
  const h = await ready();
  assert.equal(h.requests, 0, 'never during play');
  await h.pause();
  assert.equal(h.requests, 1);
  await h.pause();
  assert.equal(h.requests, 1, 'once per version');
});

test('a long first day is not enough', async () => {
  const h = await harness();
  h.play(120); await settle();
  await h.pause();
  assert.equal(h.requests, 0);
});

test('opening the menu without enough play does not ask', async () => {
  const h = await harness();
  h.play(1); await settle();
  h.time += day;
  h.prompt.left();
  h.play(REVIEW_RULES.activeMinutes - 1); await settle();
  await h.pause();
  assert.equal(h.requests, 0);
});

test('leaving the app ends the session, so returning never asks', async () => {
  const h = await ready();
  h.prompt.left();
  await h.pause();
  assert.equal(h.requests, 0);
});

test('idle time is not play: only minutes with input count', async () => {
  const h = await harness();
  h.prompt.played(); h.time += 60 * minute; h.prompt.played();
  assert.equal(h.prompt.snapshot().activeMinutes, 2);
});

test('a dropped link, a missing plan or an unavailable store does not ask or use up the attempt', async () => {
  const h = await ready();
  h.clear = false; await h.pause();
  h.clear = true; h.available = false; await h.pause();
  assert.equal(h.requests, 0);
  h.available = true; await h.pause();
  assert.equal(h.requests, 1);
});

test('closing the menu within the delay cancels the request', async () => {
  const h = await ready();
  const cancel = h.prompt.paused();
  const late = h.pending;
  cancel();
  assert.equal(h.pending, null);
  await late();
  assert.equal(h.requests, 0);
});

test('a new version waits for the cooldown', async () => {
  const h = await ready();
  await h.pause();
  const askedAt = h.time;
  const soon = await harness({ version: '1.1.0', saved: h.saved, time: askedAt + REVIEW_RULES.cooldown - 30 * minute });
  soon.play(REVIEW_RULES.activeMinutes); await soon.pause();
  assert.equal(soon.requests, 0);
  const later = await harness({ version: '1.1.0', saved: h.saved, time: askedAt + REVIEW_RULES.cooldown });
  later.play(REVIEW_RULES.activeMinutes); await later.pause();
  assert.equal(later.requests, 1);
});

test('unreadable or unwritable storage asks nobody', async () => {
  const unreadable = await ready({ saved: 'broken' });
  await unreadable.pause();
  assert.equal(unreadable.requests, 0);
  const unwritable = await ready();
  unwritable.failWrites = true;
  await unwritable.pause();
  assert.equal(unwritable.requests, 0);
});

test('damaged records fall back to safe values', () => {
  assert.deepEqual(normalizeReview({ playDays: -4, lastPlayDay: 'x', requestedVersion: 3, requestedAt: 'y' }), normalizeReview(null));
  assert.equal(normalizeReview({ playDays: 99, lastPlayDay: '2026-06-01' }).playDays, REVIEW_RULES.playDays);
});
