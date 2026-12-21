// Google Play release helper for .github/workflows/android-play-release.yml (isobot Play release contract v1).
//
//   node tools/play-release.mjs validate --version-code N --version-name X.Y.Z [--release-notes-file F]
//   node tools/play-release.mjs upload   --bundle app.aab --version-code N --version-name X.Y.Z [--release-notes-file F] [--track internal]
//
// upload reads the service-account key from GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (never from argv, never printed), gets a
// short-lived androidpublisher token, then does one edit: insert -> bundles.upload -> tracks.update (completed) ->
// commit. If anything after insert fails, the edit is deleted so nothing half-made is left in Play Console.
import { createHash, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

export const PACKAGE = 'com.thumble.android';
export const TRACKS = ['internal'];
const MAX_VERSION_CODE = 2_100_000_000;
const MAX_RELEASE_NOTES = 500;
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const UPLOAD_API = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

export function validate({versionCode, versionName, releaseNotes = '', track = 'internal'}) {
  if (!/^[1-9][0-9]{0,9}$/.test(String(versionCode)) || Number(versionCode) > MAX_VERSION_CODE) {
    throw Error('version_code must be a positive integer <= 2100000000');
  }
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(versionName)) throw Error('version_name must be MAJOR.MINOR.PATCH');
  if ([...releaseNotes].length > MAX_RELEASE_NOTES) {
    throw Error(`release_notes must be at most ${MAX_RELEASE_NOTES} characters (got ${[...releaseNotes].length})`);
  }
  if (!TRACKS.includes(track)) throw Error(`track must be one of ${TRACKS.join(', ')}`);
  return Number(versionCode);
}

export function trackRelease({versionCode, versionName, releaseNotes = ''}) {
  const release = {name: versionName, versionCodes: [String(versionCode)], status: 'completed'};
  if (releaseNotes.trim()) release.releaseNotes = [{language: 'en-US', text: releaseNotes.trim()}];
  return release;
}

const base64url = value => Buffer.from(value).toString('base64url');

export function serviceAccountAssertion(account, now = Math.floor(Date.now() / 1000)) {
  if (account?.type !== 'service_account' || !account.client_email || !account.private_key) {
    throw Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not a service-account key');
  }
  const audience = account.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = `${base64url(JSON.stringify({alg: 'RS256', typ: 'JWT'}))}.${base64url(JSON.stringify({
    iss: account.client_email, scope: SCOPE, aud: audience, iat: now, exp: now + 3600,
  }))}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(account.private_key, 'base64url');
  return {audience, assertion: `${unsigned}.${signature}`};
}

async function accessToken(account, fetchImpl) {
  const {audience, assertion} = serviceAccountAssertion(account);
  const response = await fetchImpl(audience, {
    method: 'POST',
    headers: {'content-type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw Error(`Google token request failed with HTTP ${response.status}: ${body.error ?? ''}`);
  return body.access_token;
}

export class PlayClient {
  constructor(token, {packageName = PACKAGE, fetchImpl = fetch} = {}) {
    if (!token) throw Error('No Play access token');
    this.token = token;
    this.packageName = packageName;
    this.fetch = fetchImpl;
  }

  async request(method, url, {body, contentType = 'application/json'} = {}) {
    const response = await this.fetch(url, {
      method,
      headers: {authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : {'content-type': contentType})},
      body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(15 * 60_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw Error(`${method} ${url.split('?')[0]} failed with HTTP ${response.status}: ${text.slice(0, 2000).replaceAll(this.token, '[redacted]')}`);
    }
    return text ? JSON.parse(text) : {};
  }

  edits(suffix = '') { return `${API}/${encodeURIComponent(this.packageName)}/edits${suffix}`; }

  async publish({bundle, versionCode, versionName, releaseNotes = '', track = 'internal'}) {
    const data = readFileSync(bundle);
    const sha256 = createHash('sha256').update(data).digest('hex');
    const edit = await this.request('POST', this.edits(), {body: {}});
    if (!edit.id) throw Error('edits.insert returned no edit id');
    const id = encodeURIComponent(edit.id);
    try {
      const uploaded = await this.request('POST',
        `${UPLOAD_API}/${encodeURIComponent(this.packageName)}/edits/${id}/bundles?uploadType=media`,
        {body: data, contentType: 'application/octet-stream'});
      if (String(uploaded.versionCode) !== String(versionCode)) {
        throw Error(`Play read versionCode ${uploaded.versionCode} from the bundle, expected ${versionCode}`);
      }
      if (uploaded.sha256 && uploaded.sha256.toLowerCase() !== sha256) throw Error("Play's SHA-256 for the bundle differs from the local file");
      await this.request('PUT', this.edits(`/${id}/tracks/${track}`), {body: {track, releases: [trackRelease({versionCode, versionName, releaseNotes})]}});
      await this.request('POST', this.edits(`/${id}:commit`));
    } catch (error) {
      await this.request('DELETE', this.edits(`/${id}`)).catch(cleanup => console.warn(`warning: could not delete Play edit: ${cleanup.message}`));
      throw error;
    }
    return {packageName: this.packageName, versionCode: Number(versionCode), versionName, track, sha256};
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const {values} = parseArgs({args: rest, options: {
    bundle: {type: 'string'}, 'version-code': {type: 'string'}, 'version-name': {type: 'string'},
    'release-notes-file': {type: 'string'}, track: {type: 'string', default: 'internal'}, package: {type: 'string', default: PACKAGE},
  }});
  const releaseNotes = values['release-notes-file'] ? readFileSync(values['release-notes-file'], 'utf8') : '';
  const input = {versionCode: values['version-code'], versionName: values['version-name'], releaseNotes, track: values.track};
  input.versionCode = validate(input);
  if (command === 'validate') return console.log('Play release inputs are valid');
  if (command !== 'upload') throw Error('Usage: play-release.mjs validate|upload ...');
  if (!values.bundle) throw Error('--bundle is required');
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) throw Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set');
  const client = new PlayClient(await accessToken(JSON.parse(raw), fetch), {packageName: values.package});
  const result = await client.publish({...input, bundle: values.bundle});
  console.log(`Uploaded ${result.packageName} ${result.versionName} (${result.versionCode}) to ${result.track} as completed; AAB SHA-256 ${result.sha256}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
}
