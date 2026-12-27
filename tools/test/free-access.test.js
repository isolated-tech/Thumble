import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createWorker } from '../../apps/entitlements/src/worker.js';
import { createPurchaseStore, showsPlans } from '../../apps/mobile/src/purchases/core.js';
import { summarizeUsage } from '../usage-report.mjs';

const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const config = JSON.parse(readFileSync(new URL('../../config/monetization.json', import.meta.url), 'utf8'));
const keys = generateKeyPairSync('ed25519');
const body = { platform: 'ios', free: true, version: '1.2.0', played: false, receiverId: id, nonce: id, phoneId: id };
function setup(overrides = {}) {
  const points = [];
  const env = { FREE_ACCESS: 'true', USAGE_HASH_KEY: 'test-key', USAGE: { writeDataPoint: point => points.push(point) },
    PURCHASE_LIMITER: { limit: async () => ({ success: true }) }, APPLE_ROOT_CERTIFICATES_BASE64: '[]',
    GRANT_PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), ...overrides };
  return { env, points };
}
const post = (value, env, verifier = async () => { throw Error('must not verify'); }) => createWorker(async () => verifier)
  .fetch(new Request('https://test.invalid/v1/grants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }), env);
async function payload(response) {
  assert.equal(response.status, 200);
  const grant = await response.json(), data = Buffer.from(grant.payload, 'base64');
  assert(verify(null, data, keys.publicKey, Buffer.from(grant.signature, 'base64')));
  return JSON.parse(data);
}

test('free access signs the grant receivers already accept, on both platforms', async () => {
  const { env } = setup();
  for (const platform of ['ios', 'android']) {
    const grant = await payload(await post({ ...body, platform }, env));
    assert.equal(grant.pro, true); assert.equal(grant.productId, 'thumble_pro_lifetime');
    assert.equal(grant.receiverId, id); assert.equal(grant.nonce, id);
    assert(grant.expiresAt - grant.issuedAt <= 7 * 86400);
  }
});
test('free access is refused when switched off, malformed, or not asked for', async () => {
  for (const FREE_ACCESS of [undefined, 'false', '']) assert.equal((await post(body, setup({ FREE_ACCESS }).env)).status, 403);
  const { env, points } = setup();
  assert.equal((await post({ ...body, phoneId: 'x' }, env)).status, 400);
  assert.equal((await post({ ...body, platform: 'web' }, env)).status, 400);
  // Versions from before free access keep the purchase-only behavior.
  assert.equal((await post({ ...body, free: undefined }, env)).status, 400);
  assert.equal((await post({ ...body, free: 'true' }, env)).status, 400);
  assert.equal((await payload(await post({ ...body, free: undefined, proof: 'purchase-proof' }, env, async () => false))).pro, false);
  assert.equal(points.length, 0);
});
test('a plan is still verified, and a lapsed or unverifiable one falls back to free access', async () => {
  const { env, points } = setup(), until = Date.now() / 1000 + 3600, proven = { ...body, productId: 'thumble_yearly', proof: 'purchase-proof' };
  let verified = 0;
  assert.equal((await payload(await post(proven, env, async () => { verified++; return { pro: true, until }; }))).expiresAt, until);
  assert.equal(verified, 1);
  const lapsed = await payload(await post(proven, env, async () => ({ pro: false, until: null })));
  assert.equal(lapsed.pro, true); assert(lapsed.expiresAt > until);
  assert.equal((await payload(await post(proven, env, async () => { throw Error('Apple is down'); }))).pro, true);
  assert.deepEqual(points.map(point => point.blobs[3]), ['plan', 'free', 'free']);
  const off = setup({ FREE_ACCESS: 'false' }).env;
  assert.equal((await payload(await post(proven, off, async () => ({ pro: false, until: null })))).pro, false);
  assert.equal((await post(proven, off, async () => { throw Error('Apple is down'); })).status, 422);
});
test('usage keeps a scrambled phone ID only, and can never block a grant', async () => {
  const { env, points } = setup();
  await post({ ...body, played: true }, env); await post({ ...body, phoneId: other, version: '<script>' }, env);
  assert.deepEqual(points[0].blobs, ['ios', '1.2.0', '1', 'free']);
  assert.deepEqual(points[1].blobs, ['ios', '', '0', 'free']);
  assert.match(points[0].indexes[0], /^[a-f0-9]{32}$/); assert.notEqual(points[0].indexes[0], points[1].indexes[0]);
  assert(!JSON.stringify(points).includes(id));
  await payload(await post(body, setup({ USAGE: { writeDataPoint() { throw Error('down'); } } }).env));
  const unkeyed = setup({ USAGE_HASH_KEY: undefined }); await payload(await post(body, unkeyed.env)); assert.equal(unkeyed.points.length, 0);
});

function phone({ native = { status: async () => ({ status: 'free', platform: 'ios' }), catalog: async () => [] }, freeAccess = true, pro = false, respond = async () => ({ ok: true, json: async () => ({ signed: true }) }), stored = null } = {}) {
  const sent = [], grants = [], saved = [], access = { receiverId: id, nonce: id, pro };
  const store = createPurchaseStore(native, { ...config, freeAccess }, async (_url, init) => { sent.push(JSON.parse(init.body)); return respond(); },
    { platform: 'ios', version: '1.2.0', playedStorage: { read: async () => stored, write: async value => { saved.push(value); } } });
  store.attach({ phoneId: id, accessSnapshot: () => access, sendGrant: grant => grants.push(grant) });
  return { store, sent, grants, saved, access };
}
test('a phone without a plan asks for free access and delivers the grant', async () => {
  const { store, sent, grants } = phone();
  await store.verifyOnMac();
  assert.deepEqual(sent, [{ platform: 'ios', free: true, version: '1.2.0', played: false, receiverId: id, nonce: id, phoneId: id }]);
  assert.equal(grants.length, 1);
  const paid = phone({ freeAccess: false }); await paid.store.verifyOnMac(); assert.equal(paid.sent.length, 0);
});
test('free access does not depend on the store answering', async () => {
  const { store, grants } = phone({ native: { status: async () => { throw Error('Billing unavailable'); } } });
  await store.refresh();
  assert.equal(grants.length, 1); assert.equal(store.snapshot().error, '');
});
test('refreshing leaves a working free grant alone, and reports a failed one', async () => {
  const working = phone({ pro: true }); await working.store.refresh(); assert.equal(working.sent.length, 0);
  const offline = phone({ respond: async () => ({ ok: false, status: 500 }) }); await offline.store.refresh();
  assert.match(offline.store.snapshot().error, /internet connection/);
  const ended = phone({ respond: async () => ({ ok: false, status: 403 }) }); await ended.store.refresh();
  assert.match(ended.store.snapshot().error, /Update Thumble/);
});
test('an active plan still sends its proof', async () => {
  const { store, sent } = phone({ pro: true, native: { status: async () => ({ status: 'active', platform: 'android', productId: 'thumble_yearly', proof: 'purchase-proof' }), catalog: async () => [] } });
  await store.refresh();
  assert.equal(sent[0].proof, 'purchase-proof'); assert.equal(sent[0].productId, 'thumble_yearly'); assert.equal(sent[0].platform, 'android');
});
test('the first play is counted once, without interrupting the game', async () => {
  const { store, sent, grants, saved } = phone({ pro: true });
  await store.loadPlayed();
  for (let i = 0; i < 5; i++) store.played();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length, 1); assert.equal(sent[0].played, true); assert.equal(grants.length, 0); assert.deepEqual(saved, ['1']);
  const veteran = phone({ pro: true, stored: '1' }); await veteran.store.loadPlayed(); veteran.store.played();
  assert.equal(veteran.sent.length, 0);
});
test('plans show only while they are for sale or to a player who has one', () => {
  assert.equal(showsPlans({ status: 'free' }, { freeAccess: true }), false);
  assert.equal(showsPlans({ status: 'expired' }, { freeAccess: true }), false);
  assert.equal(showsPlans({ status: 'active' }, { freeAccess: true }), true);
  assert.equal(showsPlans({ status: 'free' }, { freeAccess: false }), true);
});
test('the usage report counts phones, plays and returns within a week', () => {
  const row = (phone, day, played = '0', access = 'free') => ({ phone, platform: 'ios', played, access, day: `${day} 00:00:00` });
  const report = summarizeUsage([row('a', '2027-01-01'), row('a', '2027-01-01', '1'), row('a', '2027-01-04', '1'),
    row('b', '2027-01-01', '0', 'plan'), row('b', '2027-01-12'), row('c', '2027-01-14')], Date.parse('2027-01-15T12:00:00Z'));
  assert.deepEqual(report.ios, { connected: 3, played: 1, plan: 1, weekOld: 2, returned: 1 });
});
