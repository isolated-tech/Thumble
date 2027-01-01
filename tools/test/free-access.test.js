import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createWorker, enrollmentOpen } from '../../apps/entitlements/src/worker.js';
import { createPurchaseStore, installedWhileFree, showsPlans } from '../../apps/mobile/src/purchases/core.js';
import { summarizeUsage } from '../usage-report.mjs';

mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-10T00:00:00Z') });
const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const config = JSON.parse(readFileSync(new URL('../../config/monetization.json', import.meta.url), 'utf8'));
const keys = generateKeyPairSync('ed25519');
const body = { platform: 'ios', free: true, version: '1.2.0', played: false, receiverId: id, nonce: id, phoneId: id };
const memory = () => { const map = new Map(), meta = new Map(); return { get: async key => map.get(key) ?? null, put: async (key, value, options) => { map.set(key, value); meta.set(key, options?.metadata); }, delete: async key => { map.delete(key); }, list: async ({ prefix }) => ({ keys: [...map.keys()].filter(name => name.startsWith(prefix)).map(name => ({ name, metadata: meta.get(name) })) }), map }; };
const appTx = (overrides = {}) => ({ bundleId: 'com.thumble.ios', receiptType: 'Production', originalApplicationVersion: '202612270636', appTransactionId: 'tx-1', ...overrides });
function setup(overrides = {}) {
  const points = [];
  const env = { APPLE_BUNDLE_ID: 'com.thumble.ios', APPLE_ENVIRONMENT: 'Production', FREE_IOS_BUILDS: '202612270636', FREE_PHONES: memory(), FREE_ENROLLMENT_ENDS_AT: '2027-01-15T00:00:00Z', FREE_ENROLLMENT_MAX: '100', FREE_ACCESS: 'true', USAGE_HASH_KEY: 'test-key', USAGE: { writeDataPoint: point => points.push(point) },
    PURCHASE_LIMITER: { limit: async () => ({ success: true }) }, APPLE_ROOT_CERTIFICATES_BASE64: '[]',
    GRANT_PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), ...overrides };
  return { env, points };
}
let addresses = 0;
const post = (value, env, verifier = async () => { throw Error('must not verify'); }, decode = async signed => { if (signed !== 'signed-app-transaction') throw Error('bad signature'); return appTx(); }, ip = `203.0.113.${addresses++ % 250}`) => (mock.timers.tick(2),  createWorker(async () => verifier, async () => decode)
  .fetch(new Request('https://test.invalid/v1/grants', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(value) }), env));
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
test('free access needs proof of eligibility, not just the free flag', async () => {
  const closed = setup({ FREE_ENROLLMENT_ENDS_AT: '2027-01-05T00:00:00Z' }).env, random = () => crypto.randomUUID();
  const fresh = () => ({ ...body, receiverId: random(), nonce: random(), phoneId: random() });
  assert.equal((await post(fresh(), closed)).status, 403);
  assert.equal((await post({ ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, closed, async () => ({ pro: false, until: null }))).status, 403);
  assert.equal((await post({ ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, closed, async () => { throw Error('down'); })).status, 403);
  assert.equal((await post({ ...fresh(), appTransaction: 'forged' }, closed)).status, 403);
  assert.equal((await post({ ...fresh(), appTransaction: 'signed-app-transaction' }, closed, undefined, async () => appTx({ originalApplicationVersion: '202701050000' }))).status, 403);
  assert.equal((await post({ ...fresh(), appTransaction: 'signed-app-transaction' }, closed, undefined, async () => appTx({ bundleId: 'com.other.app' }))).status, 403);
  assert.equal((await payload(await post({ ...fresh(), appTransaction: 'signed-app-transaction' }, closed))).pro, true);
  // Anyone can enroll while the window is open; after it closes only recorded phones remain.
  const { env } = setup(), enrolled = fresh();
  assert.equal((await post(enrolled, env)).status, 200);
  env.FREE_ENROLLMENT_ENDS_AT = '2027-01-05T00:00:00Z';
  assert.equal((await post(enrolled, env)).status, 200);
  assert.equal((await post(fresh(), env)).status, 403);
});
test('the enrollment window fails closed and ends on its own', () => {
  const now = Date.parse('2027-01-10T00:00:00Z'), open = value => enrollmentOpen({ FREE_ENROLLMENT_ENDS_AT: value }, now);
  assert.equal(open('2027-01-15T00:00:00Z'), true);
  for (const value of ['2027-01-10T00:00:00Z', '2027-01-05T00:00:00Z', undefined, '', 'true', 'false', 'soon', '2027-01-15', '2027-13-45T00:00:00Z', '2027-01-15T00:00:00+02:00', 20270115, null]) assert.equal(open(value), false, String(value));
  // A far-off date can't keep it open past the Worker's own limit.
  assert.equal(open('2099-01-01T00:00:00Z'), true);
  assert.equal(enrollmentOpen({ FREE_ENROLLMENT_ENDS_AT: '2099-01-01T00:00:00Z' }, Date.parse('2027-02-02T00:00:00Z')), false);
});
test('enrollment is refused for unenrolled phones once the window has passed or is not configured', async () => {
  for (const FREE_ENROLLMENT_ENDS_AT of ['2027-01-09T00:00:00Z', undefined, '', 'true', 'garbage']) {
    const { env } = setup({ FREE_ENROLLMENT_ENDS_AT }), fresh = () => ({ ...body, receiverId: crypto.randomUUID(), nonce: crypto.randomUUID(), phoneId: crypto.randomUUID() });
    assert.equal((await post(fresh(), env)).status, 403);
    assert.equal((await post({ ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, env, async () => ({ pro: false, until: null }))).status, 403);
    assert.equal((await post({ ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, env, async () => { throw Error('down'); })).status, 403);
    assert.equal(env.FREE_PHONES.map.size, 0);
  }
});
test('enrollment is limited per address and overall, and recorded once per phone', async () => {
  const { env } = setup({ FREE_ENROLLMENT_MAX: '12' }), fresh = () => ({ ...body, receiverId: crypto.randomUUID(), nonce: crypto.randomUUID(), phoneId: crypto.randomUUID() });
  const sameAddress = []; for (let i = 0; i < 12; i++) sameAddress.push((await post(fresh(), env, undefined, undefined, '198.51.100.1')).status);
  assert.deepEqual(sameAddress, [...Array(10).fill(200), 403, 403]);
  const first = fresh(); assert.equal((await post(first, env, undefined, undefined, '198.51.100.2')).status, 200);
  assert.equal((await post(first, env, undefined, undefined, '198.51.100.2')).status, 200);
  assert.equal([...env.FREE_PHONES.map.keys()].filter(key => key.startsWith('phone:')).length, 11);
  assert.equal((await post(fresh(), env, undefined, undefined, '198.51.100.3')).status, 200);
  assert.equal((await post(fresh(), env, undefined, undefined, '198.51.100.4')).status, 403);
  // An enrolled phone does not carry anyone else: another phone ID is a new enrollment.
  assert.equal((await post({ ...first, phoneId: crypto.randomUUID() }, env, undefined, undefined, '198.51.100.5')).status, 403);
  for (const FREE_ENROLLMENT_MAX of [undefined, '', '0', '-1', 'many']) assert.equal((await post(fresh(), setup({ FREE_ENROLLMENT_MAX }).env)).status, 403);
});
test('varying client-supplied values cannot get past the overall enrollment cap', async () => {
  const { env } = setup({ FREE_ENROLLMENT_MAX: '7' });
  let granted = 0;
  for (let i = 0; i < 60; i++) {
    const phoneId = crypto.randomUUID(), ip = i % 2 ? `2001:db8:${i}::1` : `198.51.100.${i}`;
    const response = await post({ ...body, platform: i % 3 ? 'ios' : 'android', version: `9.${i}`, played: i % 2 === 0, receiverId: crypto.randomUUID(), nonce: crypto.randomUUID(), phoneId }, env, undefined, undefined, ip);
    if (response.status === 200) granted++;
  }
  assert.equal(granted, 7);
  assert.equal([...env.FREE_PHONES.map.keys()].filter(key => key.startsWith('phone:')).length, 7);
});
test('an IPv6 address counts as its /64 for the per-address cap', async () => {
  const { env } = setup(), statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await post({ ...body, phoneId: crypto.randomUUID() }, env, undefined, undefined, `2001:db8:1:2:${i}:${i}::${i + 1}`)).status);
  assert.deepEqual(statuses, [...Array(10).fill(200), 403, 403]);
});
test('a free grant is never signed without the phone store, its key, or a working store', async () => {
  const fresh = () => ({ ...body, receiverId: crypto.randomUUID(), nonce: crypto.randomUUID(), phoneId: crypto.randomUUID() });
  const broken = method => { const store = memory(); store[method] = async () => { throw Error('KV down'); }; return store; };
  const cases = { 'no binding': { FREE_PHONES: undefined }, 'no hash key': { USAGE_HASH_KEY: undefined }, 'failing get': { FREE_PHONES: broken('get') }, 'failing put': { FREE_PHONES: broken('put') }, 'failing list': { FREE_PHONES: broken('list') } };
  for (const [name, overrides] of Object.entries(cases)) {
    for (const appTransaction of [undefined, 'signed-app-transaction']) {
      const { env, points } = setup(overrides);
      for (const [label, request, verifier] of [
        ['no proof', fresh(), undefined],
        ['lapsed plan', { ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, async () => ({ pro: false, until: null })],
        ['unverifiable plan', { ...fresh(), productId: 'thumble_yearly', proof: 'purchase-proof' }, async () => { throw Error('down'); }],
      ]) {
        const response = await post({ ...request, ...(appTransaction ? { appTransaction } : {}) }, env, verifier);
        assert.equal(response.status, 503, `${name} / ${appTransaction ? 'proven' : 'unproven'} / ${label}`);
        assert.match((await response.json()).error, /temporarily unavailable/);
        assert.equal(points.length, 0);
      }
    }
  }
});
test('paid grants and renewals keep working without the free-access settings or bindings', async () => {
  const until = Date.now() / 1000 + 3600, paid = { ...body, free: undefined, productId: 'thumble_yearly', proof: 'purchase-proof' };
  for (const overrides of [{ FREE_ACCESS: undefined, FREE_PHONES: undefined, USAGE_HASH_KEY: undefined, FREE_ENROLLMENT_ENDS_AT: undefined, FREE_ENROLLMENT_MAX: undefined, FREE_IOS_BUILDS: undefined }, { FREE_ACCESS: 'true', FREE_PHONES: undefined, USAGE_HASH_KEY: undefined }]) {
    const { env } = setup(overrides), grant = await payload(await post(paid, env, async () => ({ pro: true, until })));
    assert.equal(grant.pro, true); assert.equal(grant.expiresAt, until);
    assert.equal((await post({ ...paid, free: true }, env, async () => ({ pro: true, until }))).status, 200);
  }
});
test('one Apple transaction can only unlock a few phones', async () => {
  const { env } = setup({ FREE_ENROLLMENT_ENDS_AT: '2027-01-05T00:00:00Z' }), proven = () => ({ ...body, phoneId: crypto.randomUUID(), appTransaction: 'signed-app-transaction' });
  const statuses = []; for (let i = 0; i < 7; i++) { mock.timers.tick(5); statuses.push((await post(proven(), env)).status); }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 403, 403]);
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
  const unkeyed = setup({ USAGE_HASH_KEY: undefined, FREE_HASH_KEY: 'free-key' }); await payload(await post(body, unkeyed.env)); assert.equal(unkeyed.points.length, 0);
});

function phone({ native = { status: async () => ({ status: 'free', platform: 'ios' }), catalog: async () => [] }, freeAccess = true, pro = false, respond = async () => ({ ok: true, json: async () => ({ signed: true }) }), stored = null, freeInstallStorage } = {}) {
  const sent = [], grants = [], saved = [], access = { receiverId: id, nonce: id, pro };
  const store = createPurchaseStore(native, { ...config, freeAccess }, async (_url, init) => { sent.push(JSON.parse(init.body)); return respond(); },
    { platform: 'ios', version: '1.2.0', playedStorage: { read: async () => stored, write: async value => { saved.push(value); } }, freeInstallStorage });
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
  assert.equal(showsPlans({ status: 'free', freeAccess: true }), false);
  assert.equal(showsPlans({ status: 'expired', freeAccess: true }), false);
  assert.equal(showsPlans({ status: 'active', freeAccess: true }), true);
  assert.equal(showsPlans({ status: 'free', freeAccess: false }), true);
});
test('only a phone that first installed Thumble while it was free keeps it', () => {
  const free = { iosBuilds: ['202612270636'], androidSince: '2026-12-27T17:00:00Z' };
  const at = value => Date.parse(value), android = (installedAt, updatedAt) => installedWhileFree({ installedAt: at(installedAt), updatedAt: at(updatedAt) }, free);
  assert.equal(installedWhileFree({ build: '202612270636' }, free), true);
  for (const build of ['202612230159', '202701050000', '1.0']) assert.equal(installedWhileFree({ build }, free), false);
  assert.equal(android('2026-12-28T10:00:00Z', '2027-01-02T10:00:00Z'), true);
  assert.equal(android('2026-12-22T10:00:00Z', '2027-01-02T10:00:00Z'), false);
  assert.equal(android('2027-01-03T10:00:00Z', '2027-01-03T10:00:00Z'), false);
  for (const origin of [undefined, null, {}]) assert.equal(installedWhileFree(origin, free), null);
});
test('the answer is taken once, stored, and unlocks a phone that is already connected', async () => {
  const run = async ({ stored = null, origin }) => {
    let asked = 0; const saved = [];
    const native = { status: async () => ({ status: 'free', platform: 'ios' }), catalog: async () => [], installOrigin: async () => { asked++; if (!origin) throw Error('offline'); return origin; } };
    const result = phone({ freeAccess: false, native, freeInstallStorage: { read: async () => stored, write: async value => { saved.push(value); } } });
    const first = result.store.refresh(); await result.store.loadFreeInstall(); await first;
    return { ...result, saved, asked, free: result.store.snapshot().freeAccess };
  };
  const early = await run({ origin: { build: '202612270636' } });
  assert.equal(early.free, true); assert.deepEqual(early.saved, ['1']); assert(early.sent.length > 0 && early.sent.every(request => request.free)); assert(early.grants.length > 0);
  const later = await run({ origin: { build: '202701050000' } });
  assert.equal(later.free, false); assert.deepEqual(later.saved, ['0']); assert.equal(later.sent.length, 0);
  // An Android phone that installed the paid version stays on plans after its next update.
  const updated = await run({ stored: '0', origin: { installedAt: Date.parse('2027-01-03'), updatedAt: Date.parse('2027-02-01') } });
  assert.equal(updated.free, false); assert.equal(updated.asked, 0);
  assert.equal((await run({ stored: '1' })).free, true);
  const unknown = await run({}); assert.equal(unknown.free, false); assert.deepEqual(unknown.saved, []);
});
test('the usage report counts phones, plays and returns within a week', () => {
  const row = (phone, day, played = '0', access = 'free') => ({ phone, platform: 'ios', played, access, day: `${day} 00:00:00` });
  const report = summarizeUsage([row('a', '2027-01-01'), row('a', '2027-01-01', '1'), row('a', '2027-01-04', '1'),
    row('b', '2027-01-01', '0', 'plan'), row('b', '2027-01-12'), row('c', '2027-01-14')], Date.parse('2027-01-15T12:00:00Z'));
  assert.deepEqual(report.ios, { connected: 3, played: 1, plan: 1, weekOld: 2, returned: 1 });
});
