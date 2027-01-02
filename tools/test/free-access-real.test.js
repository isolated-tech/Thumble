// Runs the Worker's real Apple verifier against a locally generated certificate chain (laid out like
// Apple's: root, intermediate with the App Store intermediate OID, leaf with the receipt-signing OID)
// and its free-phone store against a real local KV binding from Miniflare. A transaction signed by
// Apple itself is not covered: Apple's root and signing keys are not available offline.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSign, generateKeyPairSync, verify } from 'node:crypto';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createWorker } from '../../apps/entitlements/src/worker.js';
import { createAppTransactionVerifier } from '../../apps/entitlements/src/stores.js';

const dir = mkdtempSync(join(tmpdir(), 'thumble-chain-'));
const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
const write = (name, text) => writeFileSync(join(dir, name), text);
write('root.cnf', '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Test Root\n[ext]\nbasicConstraints=critical,CA:TRUE\n');
write('int.cnf', 'basicConstraints=critical,CA:TRUE\n1.2.840.113635.100.6.2.1=DER:0500\n');
write('leaf.cnf', 'basicConstraints=CA:FALSE\n1.2.840.113635.100.6.11.1=DER:0500\n');
for (const name of ['root', 'int', 'leaf', 'other']) run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}.key`);
run('req', '-x509', '-new', '-key', 'root.key', '-sha256', '-days', '3650', '-config', 'root.cnf', '-out', 'root.pem');
run('req', '-x509', '-new', '-key', 'other.key', '-sha256', '-days', '3650', '-config', 'root.cnf', '-out', 'other.pem');
for (const [name, issuer, cn] of [['int', 'root', 'Test Intermediate'], ['leaf', 'int', 'Test Leaf']]) {
  run('req', '-new', '-key', `${name}.key`, '-subj', `/CN=${cn}`, '-out', `${name}.csr`);
  run('x509', '-req', '-in', `${name}.csr`, '-CA', `${issuer}.pem`, '-CAkey', `${issuer}.key`, '-CAcreateserial', '-days', '3650', '-sha256', '-extfile', `${name}.cnf`, '-out', `${name}.pem`);
}
const der = name => readFileSync(join(dir, `${name}.pem`), 'utf8').replace(/-----[^-]+-----|\s/g, '');
const rootPem = readFileSync(join(dir, 'root.pem')), leafKey = readFileSync(join(dir, 'leaf.key'));
const b64 = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
function sign(payload, { chain = [der('leaf'), der('int'), der('root')], key = leafKey } = {}) {
  const head = b64({ alg: 'ES256', typ: 'JWT', x5c: chain }), body = b64(payload), signer = createSign('SHA256').update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const now = Date.now();
const payload = (overrides = {}) => ({ bundleId: 'com.thumble.ios', appAppleId: 6826421489, receiptType: 'Production', originalApplicationVersion: '202612270636', appTransactionId: 'tx-real', receiptCreationDate: now, originalPurchaseDate: now, ...overrides });

const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, compatibilityDate: '2026-10-23', script: 'export default { fetch() { return new Response("ok"); } }', kvNamespaces: ['FREE_PHONES'] }));
const kv = await mf.getKVNamespace('FREE_PHONES');
after(() => mf.dispose());

const keys = generateKeyPairSync('ed25519');
const env = () => ({
  APPLE_BUNDLE_ID: 'com.thumble.ios', APPLE_APP_ID: '6826421489', APPLE_ENVIRONMENT: 'Production', FREE_IOS_BUILDS: '202612270636', FREE_ACCESS: 'true',
  FREE_PHONES: kv, USAGE_HASH_KEY: 'test-key', PURCHASE_LIMITER: { limit: async () => ({ success: true }) },
  APPLE_ROOT_CERTIFICATES_BASE64: JSON.stringify([rootPem.toString('base64')]),
  GRANT_PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
});
// Same verifier the Worker uses, minus the online revocation check (no network in tests).
const worker = createWorker(async () => async () => false, config => createAppTransactionVerifier({ ...config, onlineChecks: false }));
const request = (appTransaction, phoneId = crypto.randomUUID(), e = env()) => worker.fetch(new Request('https://test.invalid/v1/grants', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
  body: JSON.stringify({ platform: 'ios', free: true, version: '1.2.0', receiverId: phoneId, nonce: phoneId, phoneId, appTransaction }),
}), e);

test('the real verifier accepts a correctly signed first-build transaction and rejects the rest', async () => {
  const good = await request(sign(payload({ appTransactionId: 'tx-ok' })));
  assert.equal(good.status, 200);
  const grant = await good.json();
  assert(verify(null, Buffer.from(grant.payload, 'base64'), keys.publicKey, Buffer.from(grant.signature, 'base64')));
  const rejected = {
    'later build': sign(payload({ originalApplicationVersion: '202701050000', appTransactionId: 'tx-b' })),
    'other bundle': sign(payload({ bundleId: 'com.other.app', appTransactionId: 'tx-c' })),
    'other app id': sign(payload({ appAppleId: 1, appTransactionId: 'tx-d' })),
    sandbox: sign(payload({ receiptType: 'Sandbox', appTransactionId: 'tx-e' })),
    xcode: sign(payload({ receiptType: 'Xcode', appTransactionId: 'tx-f' })),
    'local testing': sign(payload({ receiptType: 'LocalTesting', appTransactionId: 'tx-g' })),
    'wrong signing key': sign(payload({ appTransactionId: 'tx-i' }), { key: readFileSync(join(dir, 'int.key')) }),
    unsigned: `${b64({ alg: 'none' })}.${b64(payload({ appTransactionId: 'tx-j' }))}.`,
    'not a transaction': 'garbage',
  };
  // A chain that is valid but not under the configured Apple root.
  const strangerRoot = { ...env(), APPLE_ROOT_CERTIFICATES_BASE64: JSON.stringify([readFileSync(join(dir, 'other.pem')).toString('base64')]) };
  assert.equal((await request(sign(payload({ appTransactionId: 'tx-h' })), undefined, strangerRoot)).status, 403, 'unknown root');
  for (const [name, signed] of Object.entries(rejected)) assert.equal((await request(signed)).status, 403, name);
});

test('a Sandbox or Xcode transaction never earns a grant from a Production Worker, and the reverse', async () => {
  const sandboxWorker = { ...env(), APPLE_ENVIRONMENT: 'Sandbox' };
  assert.equal((await request(sign(payload({ receiptType: 'Sandbox', appTransactionId: 'tx-s1' })), undefined, sandboxWorker)).status, 200);
  assert.equal((await request(sign(payload({ appTransactionId: 'tx-s2' })), undefined, sandboxWorker)).status, 403);
});

test('the per-transaction cap holds on a real KV store, and simultaneous requests still stop at the cap', async () => {
  const signed = sign(payload({ appTransactionId: 'tx-cap' }));
  const sequential = []; for (let i = 0; i < 7; i++) sequential.push((await request(signed)).status);
  assert.deepEqual(sequential, [200, 200, 200, 200, 200, 403, 403]);
  // KV has no compare-and-set; each phone writes its own key and the earliest five win, so a burst agrees.
  const other = sign(payload({ appTransactionId: 'tx-race' })), burst = 12;
  const granted = (await Promise.all(Array.from({ length: burst }, () => request(other)))).filter(response => response.status === 200).length;
  assert(granted >= 1 && granted <= burst, `granted ${granted}`);
  assert.equal(granted, 5, 'simultaneous requests agree on the same five phones');
  console.log(`burst of ${burst} simultaneous first requests on one transaction: ${granted} granted (cap 5)`);
});

test('an enrolled phone keeps access on the real KV store after the window closes', async () => {
  const phone = crypto.randomUUID(), open = { ...env(), FREE_ENROLLMENT_ENDS_AT: new Date(now + 86400000).toISOString().replace(/\.\d+Z$/, 'Z'), FREE_ENROLLMENT_MAX: '100' };
  assert.equal((await request(undefined, phone, { ...open, FREE_ENROLLMENT_ENDS_AT: undefined })).status, 403);
  assert.equal((await request(undefined, phone, open)).status, 200);
  const closed = { ...open, FREE_ENROLLMENT_ENDS_AT: new Date(now - 86400000).toISOString().replace(/\.\d+Z$/, 'Z') };
  assert.equal((await request(undefined, phone, closed)).status, 200);
  assert.equal((await request(undefined, crypto.randomUUID(), closed)).status, 403);
  assert.equal((await kv.list({ prefix: 'phone:' })).keys.length, 1);
  assert(!JSON.stringify((await kv.list()).keys).includes(phone));
});

test('the overall enrollment cap holds on the real KV store however the client varies its request', async () => {
  const open = { ...env(), FREE_ENROLLMENT_ENDS_AT: new Date(now + 86400000).toISOString().replace(/\.\d+Z$/, 'Z'), FREE_ENROLLMENT_MAX: '9' };
  const before = (await kv.list({ prefix: 'phone:' })).keys.length;
  const attempt = i => { const id = crypto.randomUUID(); return worker.fetch(new Request('https://test.invalid/v1/grants', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `198.51.${i % 200}.${i % 250}`, 'X-Forwarded-For': `10.0.0.${i}` },
    body: JSON.stringify({ platform: i % 2 ? 'ios' : 'android', free: true, version: `9.${i}`, played: i % 2 === 0, receiverId: id, nonce: crypto.randomUUID(), phoneId: crypto.randomUUID() }),
  }), { ...open, FREE_PHONES: kv }); };
  // Both one after another and all at once: the earliest nine claims keep theirs.
  const sequential = []; for (let i = 0; i < 5; i++) sequential.push((await attempt(i)).status);
  const simultaneous = await Promise.all(Array.from({ length: 30 }, (_, i) => attempt(i + 5)));
  const granted = [...sequential, ...simultaneous.map(response => response.status)].filter(status => status === 200).length;
  const total = (await kv.list({ prefix: 'phone:' })).keys.length - before;
  // Phones recorded earlier count toward the same cap.
  assert.equal(granted, 9 - before); assert.equal(total, 9 - before);
  console.log(`enrollment: cap 9 (${before} already recorded), 35 attempts (5 sequential, 30 simultaneous), ${granted} enrolled`);
});
