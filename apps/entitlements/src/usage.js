import { createHmac } from 'node:crypto';

/**
 * One data point per grant a free-access app version asks for: which (scrambled) phone,
 * its platform and app version, and whether it has ever sent input to a game. Cloudflare
 * Analytics Engine drops the data after three months. No receiver ID, IP address, purchase
 * proof or raw phone ID is stored. Nothing here may ever keep a player from their game.
 */
export async function recordUsage(env, { phoneId, platform, version, played, access }) {
  try {
    if (!env.USAGE || !env.USAGE_HASH_KEY) return;
    const phone = createHmac('sha256', env.USAGE_HASH_KEY).update(phoneId.toLowerCase()).digest('hex').slice(0, 32);
    const appVersion = typeof version === 'string' && /^\d+(\.\d+){0,3}$/.test(version) ? version : '';
    env.USAGE.writeDataPoint({ indexes: [phone], blobs: [platform, appVersion, played === true ? '1' : '0', access], doubles: [1] });
  } catch { /* Usage counts are best effort. */ }
}

/** Keyed hash of an identifier, so stored lists never hold a raw phone ID. */
export function keyedHash(env, label, value) {
  const key = env.FREE_HASH_KEY || env.USAGE_HASH_KEY;
  if (!key) return null;
  return createHmac('sha256', key).update(`${label}:${String(value).toLowerCase()}`).digest('hex');
}
