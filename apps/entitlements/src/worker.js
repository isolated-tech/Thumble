import { createAppleVerifier, createAppTransactionVerifier, googleVerifier } from './stores.js';
import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';
import { PLAN_IDS, createGrant } from './grants.js';
import { keyedHash, recordUsage } from './usage.js';

function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

const MAX_PHONES_PER_APP_TRANSACTION = 5;
// Enrollment of phones that can't send proof is capped per network address and overall, and
// can never stay open past this date, whatever FREE_ENROLLMENT_ENDS_AT says.
const MAX_ENROLLMENTS_PER_ADDRESS = 10;
const ENROLLMENT_HARD_END = Date.parse('2027-02-01T00:00:00Z');
const ENROLLMENT_CLAIM_TTL = 30 * 86400;

/** The enrollment window is open only for a well-formed UTC timestamp that is still ahead. Anything else is closed. */
export function enrollmentOpen(env, now = Date.now()) {
  const value = env.FREE_ENROLLMENT_ENDS_AT;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return false;
  const end = Date.parse(value);
  return Number.isFinite(end) && now < Math.min(end, ENROLLMENT_HARD_END);
}

function positiveInteger(value) {
  return typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : 0;
}

/** IPv4 as is; IPv6 reduced to its /64, since one subscriber controls a whole /64. */
function networkAddress(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::'), first = head ? head.split(':') : [], last = ip.includes('::') && tail ? tail.split(':') : [];
  return [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last].slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':');
}

class Unavailable extends Error {}

// KV has no compare-and-set, so a cap is enforced without counters: each claimant writes its own
// key (no lost updates), lists the claims under the prefix, and only the earliest `cap` by time
// written keep theirs, so simultaneous requests agree. List results can lag across locations, so a
// few extra can pass; the per-address request limiter bounds how many.
async function claim(store, prefix, name, cap, options = {}) {
  const own = prefix + name;
  await store.put(own, '1', { metadata: { t: Date.now() }, ...options });
  const claims = []; let cursor;
  for (let page = 0; page < Math.ceil(cap / 1000) + 2; page++) {
    const result = await store.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
    claims.push(...result.keys.map(entry => ({ name: entry.name, t: Number(entry.metadata?.t) || 0 })));
    if (result.list_complete !== false || !result.cursor) break;
    cursor = result.cursor;
  }
  const winners = claims.sort((a, b) => a.t - b.t || (a.name < b.name ? -1 : 1)).slice(0, cap);
  if (winners.some(entry => entry.name === own)) return true;
  await store.delete(own);
  return false;
}

// Free access is only for phones that installed Thumble while it was free. The caller
// controls every field of the request, so eligibility needs proof the Worker can check:
// an iOS AppTransaction signed by Apple whose first build is on the free list, or a phone
// recorded during the short enrollment window (FREE_ENROLLMENT_ENDS_AT) for app versions
// that cannot send proof. Returns true, false, or throws Unavailable when the phone store or
// hash key is missing or failing: a new free grant is never signed without its caps.
async function freeEligible(env, appTransactionVerifier, { platform, phoneId, appTransaction, appleConfig, ip }) {
  const phone = keyedHash(env, 'phone', phoneId), store = env.FREE_PHONES;
  if (!store || !phone) throw new Unavailable();
  try {
    let transaction = null;
    if (platform === 'ios' && typeof appTransaction === 'string' && appTransaction.length > 0 && appTransaction.length <= 24000) {
      try {
        const builds = String(env.FREE_IOS_BUILDS || '').split(',').map(value => value.trim()).filter(Boolean);
        const decoded = await (await appTransactionVerifier(appleConfig(env)))(appTransaction);
        const id = decoded.appTransactionId ?? decoded.originalPurchaseDate;
        if (decoded.bundleId === env.APPLE_BUNDLE_ID && decoded.receiptType === env.APPLE_ENVIRONMENT && builds.includes(String(decoded.originalApplicationVersion)) && id !== undefined) transaction = id;
      } catch { /* An unverifiable transaction falls through to the recorded phones. */ }
    }
    if (transaction !== null) {
      const prefix = `tx:${keyedHash(env, 'tx', transaction)}:`;
      if (await store.get(prefix + phone)) return true;
      return await claim(store, prefix, phone, MAX_PHONES_PER_APP_TRANSACTION);
    }
    if (await store.get(`phone:${phone}`)) return true;
    if (!enrollmentOpen(env)) return false;
    const limit = positiveInteger(env.FREE_ENROLLMENT_MAX), address = keyedHash(env, 'ip', networkAddress(ip));
    if (!limit || !address) return false;
    // Per network address first, then overall; the phone record itself is the overall claim.
    const perAddress = `ipclaim:${address}:`;
    if (!await claim(store, perAddress, phone, MAX_ENROLLMENTS_PER_ADDRESS, { expirationTtl: ENROLLMENT_CLAIM_TTL })) return false;
    if (await claim(store, 'phone:', phone, limit)) return true;
    await store.delete(perAddress + phone);
    return false;
  } catch { throw new Unavailable(); }
}

export function createWorker(appleFactory = createAppleVerifier, appTransactionFactory = createAppTransactionVerifier) {
  const appleConfig = env => ({
    environment: env.APPLE_ENVIRONMENT,
    bundleId: env.APPLE_BUNDLE_ID, appId: env.APPLE_APP_ID,
    keyId: env.APPLE_KEY_ID, issuerId: env.APPLE_ISSUER_ID,
    signingKey: env.APPLE_PRIVATE_KEY,
    allowSandboxReview: env.APPLE_REVIEW_SANDBOX_ENABLED === 'true',
    roots: JSON.parse(env.APPLE_ROOT_CERTIFICATES_BASE64).map(value => Buffer.from(value, 'base64')),
  });
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/health') {
        try {
          await appleFactory(appleConfig(env));
          const key = createPrivateKey(env.GRANT_PRIVATE_KEY);
          if (key.asymmetricKeyType !== 'ed25519' || sign(null, Buffer.from('thumble-verifier-health'), key).length !== 64) throw Error('Invalid key');
          return json({ service: 'thumble-purchases', environment: env.APPLE_ENVIRONMENT, configured: true });
        } catch { return json({ service: 'thumble-purchases', configured: false }, 503); }
      }
      if (url.pathname !== '/v1/grants' || request.method !== 'POST') return json({}, 404);
      if (!(await env.PURCHASE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })).success) return json({ error: 'Too many verification attempts. Try again shortly.' }, 429);
      if (!request.headers.get('content-type')?.startsWith('application/json')) return json({}, 415);
      if (Number(request.headers.get('content-length')) > 32768) return json({}, 413);
      try {
        const chunks = []; let size = 0;
        if (!request.body) return json({}, 400);
        for await (const chunk of request.body) {
          size += chunk.length;
          if (size > 32768) return json({}, 413);
          chunks.push(chunk);
        }
        const { platform, proof, receiverId, nonce, phoneId, productId = 'thumble_pro_lifetime', free, version, played, appTransaction } = JSON.parse(Buffer.concat(chunks).toString());
        // Free access: app versions that ask for it play without a plan while FREE_ACCESS
        // is on. Older versions never send `free` and keep the purchase-only behavior.
        const wantsFree = free === true, freeAccess = wantsFree && env.FREE_ACCESS === 'true';
        const validIds = [receiverId, nonce, phoneId].every(value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value));
        const eligible = async () => { try { return await freeEligible(env, appTransactionFactory, { platform, phoneId, appTransaction, appleConfig, ip: request.headers.get('CF-Connecting-IP') || 'unknown' }); } catch (error) { if (error instanceof Unavailable) return null; throw error; } };
        const unavailable = () => json({ error: 'Free access is temporarily unavailable. Try again shortly.' }, 503);
        const decide = async () => { const result = await eligible(); return result === null ? unavailable() : result ? await respond('free', true) : json({ error: 'Update Thumble to keep playing.' }, 403); };
        const respond = async (access, pro, until = null) => {
          const grant = createGrant({ receiverId, nonce, phoneId, pro, until }, env.GRANT_PRIVATE_KEY);
          if (wantsFree && pro) await recordUsage(env, { phoneId, platform, version, played, access });
          return json(grant);
        };
        if (wantsFree && !proof) {
          if (!validIds || !['ios', 'android'].includes(platform)) return json({}, 400);
          return freeAccess ? await decide() : json({ error: 'Update Thumble to keep playing.' }, 403);
        }
        if (platform !== 'ios' && !(platform === 'android' && env.GOOGLE_PACKAGE_NAME && env.GOOGLE_CREDENTIALS_JSON)) return json({ error: 'This store is not configured.' }, 503);
        if (typeof productId !== 'string' || !PLAN_IDS.includes(productId) || typeof proof !== 'string' || proof.length < 8 || proof.length > 24000 || !validIds) return json({}, 400);
        // A plan is still verified first, which is also what acknowledges Google purchases.
        // A lapsed or unverifiable one then falls back to free access.
        try {
          const verify = platform === 'ios' ? await appleFactory(appleConfig(env)) : googleVerifier({ packageName: env.GOOGLE_PACKAGE_NAME, credentials: JSON.parse(env.GOOGLE_CREDENTIALS_JSON) });
          // Older verifiers and test doubles return a bare boolean.
          const result = await verify(proof, productId);
          const { pro, until } = typeof result === 'boolean' ? { pro: result, until: null } : result;
          if (pro || !freeAccess) return await respond('plan', pro, until);
        } catch (error) { if (!freeAccess) throw error; }
        return await decide();
      } catch {
        // Purchase proofs and credentials must never appear in logs or error responses.
        return json({ error: 'Purchase verification failed. Retry Restore Purchases.' }, 422);
      }
    },
  };
}

export default createWorker();
