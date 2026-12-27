// Free-access funnel: phones that connected, played, and came back within 7 days.
// CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Account Analytics: Read) come from the environment.
import { fileURLToPath } from 'node:url';

const DAY = 86_400_000;
const QUERY = `SELECT index1 AS phone, blob1 AS platform, blob3 AS played, blob4 AS access,
  toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day
  FROM thumble_usage GROUP BY phone, platform, played, access, day FORMAT JSON`;

/** @param {{ phone: string, platform: string, played: string, access: string, day: string }[]} rows */
export function summarizeUsage(rows, now = Date.now()) {
  const phones = new Map();
  for (const row of rows) {
    const day = Date.parse(`${row.day.slice(0, 10)}T00:00:00Z`);
    const phone = phones.get(row.phone) ?? { platform: row.platform, played: false, plan: false, days: new Set() };
    phone.played ||= row.played === '1'; phone.plan ||= row.access === 'plan'; phone.days.add(day);
    phones.set(row.phone, phone);
  }
  const result = {};
  for (const phone of phones.values()) {
    const first = Math.min(...phone.days);
    const total = result[phone.platform] ??= { connected: 0, played: 0, plan: 0, weekOld: 0, returned: 0 };
    total.connected++;
    if (phone.played) total.played++;
    if (phone.plan) total.plan++;
    // Only phones whose first 7 days are over count toward the return rate.
    if (now - first < 8 * DAY) continue;
    total.weekOld++;
    if ([...phone.days].some(day => day > first && day <= first + 7 * DAY)) total.returned++;
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!account || !token) throw Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.');
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: QUERY, signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Error(`Cloudflare answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const usage = summarizeUsage((await response.json()).data);
  if (!Object.keys(usage).length) console.log('No usage recorded yet.');
  else console.table(usage);
}
