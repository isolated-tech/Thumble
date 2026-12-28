import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PlayClient, serviceAccountAssertion, trackRelease, validate } from '../play-release.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/android-play-release.yml', import.meta.url), 'utf8');

test('Play release inputs follow the isobot contract', () => {
  assert.equal(validate({versionCode: '12', versionName: '1.2.0'}), 12);
  assert.equal(validate({versionCode: '2100000000', versionName: '10.0.1', releaseNotes: 'x'.repeat(500)}), 2100000000);
  for (const versionCode of ['0', '-1', '012', '1.5', '2100000001', '', 'abc']) {
    assert.throws(() => validate({versionCode, versionName: '1.2.0'}), /version_code/);
  }
  for (const versionName of ['1.2', 'v1.2.0', '1.2.0-beta', '']) {
    assert.throws(() => validate({versionCode: '12', versionName}), /version_name/);
  }
  assert.throws(() => validate({versionCode: '12', versionName: '1.2.0', releaseNotes: 'x'.repeat(501)}), /release_notes/);
  assert.throws(() => validate({versionCode: '12', versionName: '1.2.0', track: 'production'}), /track/);
});

test('the track release is completed and carries notes only when given', () => {
  assert.deepEqual(trackRelease({versionCode: 12, versionName: '1.2.0'}), {name: '1.2.0', versionCodes: ['12'], status: 'completed'});
  assert.deepEqual(trackRelease({versionCode: 12, versionName: '1.2.0', releaseNotes: ' Fixes \n'}).releaseNotes, [{language: 'en-US', text: 'Fixes'}]);
});

test('the service-account assertion is a signed RS256 JWT for the androidpublisher scope', () => {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const account = {type: 'service_account', client_email: 'ci@example.iam.gserviceaccount.com', token_uri: 'https://oauth2.example/token',
    private_key: privateKey.export({type: 'pkcs8', format: 'pem'})};
  const {audience, assertion} = serviceAccountAssertion(account, 1000);
  assert.equal(audience, 'https://oauth2.example/token');
  const [header, claims, signature] = assertion.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher', aud: audience, iat: 1000, exp: 4600});
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url'));
  assert.throws(() => serviceAccountAssertion({type: 'authorized_user'}), /not a service-account key/);
});

function fakePlay(failOn) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const call = `${init.method} ${url.replace(/^https:\/\/androidpublisher\.googleapis\.com/, '').split('?')[0]}`;
    calls.push(call);
    if (failOn && call.includes(failOn)) return new Response('{"error":"nope token-123"}', {status: 403});
    if (call.endsWith('/edits')) return Response.json({id: 'e1'});
    if (call.endsWith('/bundles')) return Response.json({versionCode: 12});
    return new Response('');
  };
  return {calls, fetchImpl};
}

test('publish runs one edit and deletes it when a step fails', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'play-release-test-'));
  try {
    const bundle = path.join(dir, 'app.aab');
    writeFileSync(bundle, 'bundle');
    const ok = fakePlay();
    const result = await new PlayClient('token-123', {fetchImpl: ok.fetchImpl}).publish({bundle, versionCode: 12, versionName: '1.2.0'});
    assert.equal(result.track, 'internal');
    assert.deepEqual(ok.calls, [
      'POST /androidpublisher/v3/applications/com.thumble.android/edits',
      'POST /upload/androidpublisher/v3/applications/com.thumble.android/edits/e1/bundles',
      'PUT /androidpublisher/v3/applications/com.thumble.android/edits/e1/tracks/internal',
      'POST /androidpublisher/v3/applications/com.thumble.android/edits/e1:commit',
    ]);
    const failed = fakePlay('/tracks/');
    await assert.rejects(new PlayClient('token-123', {fetchImpl: failed.fetchImpl}).publish({bundle, versionCode: 12, versionName: '1.2.0'}),
      error => /HTTP 403/.test(error.message) && !error.message.includes('token-123'));
    assert.equal(failed.calls.at(-1), 'DELETE /androidpublisher/v3/applications/com.thumble.android/edits/e1');
    const wrongCode = fakePlay();
    await assert.rejects(new PlayClient('t', {fetchImpl: wrongCode.fetchImpl}).publish({bundle, versionCode: 13, versionName: '1.2.0'}), /versionCode 12/);
    assert.equal(wrongCode.calls.at(-1), 'DELETE /androidpublisher/v3/applications/com.thumble.android/edits/e1');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('the release workflow keeps the contract interface and never ships a debug-signed bundle', () => {
  assert.match(workflow, /^name: Android Play release$/m);
  assert.match(workflow, /run-name: "Android Play release \$\{\{ inputs\.version_name \}\} \(\$\{\{ inputs\.version_code \}\}\) \$\{\{ inputs\.isobot_id \}\}"/);
  for (const input of ['version_code', 'version_name', 'release_notes', 'isobot_id']) assert.match(workflow, new RegExp(`^      ${input}:$`, 'm'));
  assert.match(workflow, /group: android-play-release\n\s+cancel-in-progress: false/);
  assert.match(workflow, /environment: google-play/);
  assert.match(workflow, /ANDROID_UPLOAD_CERT_SHA256: [0-9A-F]{2}(:[0-9A-F]{2}){31}\b/);
  assert.match(workflow, /name: play-release\b/);
  // The signer check must run before the upload step.
  assert.ok(workflow.indexOf('Check the bundle is signed with the upload key') < workflow.indexOf('Upload to the internal track'));
});

test('third-party actions are pinned to commit SHAs', () => {
  const uses = [...workflow.matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map(m => m[1]);
  assert.ok(uses.length > 0);
  for (const ref of uses) assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, ref);
});

test('project build code runs in a job without the signing environment or secrets', () => {
  const jobs = workflow.split(/^jobs:\n/m)[1].split(/^  (?=[a-z]+:\n)/m);
  const build = jobs.find(j => j.startsWith('build:'));
  const release = jobs.find(j => j.startsWith('release:'));
  assert.ok(build && release);
  assert.doesNotMatch(build, /secrets\.|environment:|upload\.jks/);
  assert.match(release, /environment: google-play/);
  assert.doesNotMatch(release, /npm ci|gradlew|expo prebuild/);
});
