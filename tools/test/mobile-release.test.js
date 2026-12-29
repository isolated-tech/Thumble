import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertJourneyReport, assertSmokeReport, sourceIdentity } from '../mobile/common.mjs';
import { verifyManifest } from '../mobile/release-manifest.mjs';

// argent 0.32's words, as they failed two good runs on 2026-12-27.
const smallMotion = 'the screen settled, but a small part of it was still changing while it did — a spinner, a caret, a progress dot. If it is a loading spinner then the screen had not finished loading.';

function fixture() {
  const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
  const app = { bundleId: 'com.thumble.ios', version: '1.0.0', buildNumber: '7', platform: 'iPhoneOS',
    sourceCommit: source.commit, sourceTree: source.tree, lockSha256: 'lock',
    bundleSha256: 'bundle', assetsSha256: 'assets' };
  const manifest = { schemaVersion: 1, source, app,
    artifact: { sha256: 'ipa' }, check: { sha256: 'checks' }, smokeSha256: 'smoke' };
  const actual = { source: { ...source }, app: { ...app }, ipaSha256: 'ipa', lockSha256: 'lock',
    checkSha256: 'checks', smokeSha256: 'smoke', testSha256: 'test', reportHashes: ['pass1', 'pass2'],
    smoke: { source: { ...source }, configuration: 'Release', platform: 'ios-simulator', productionBundle: true,
      app: { ...app }, testSha256: 'test', reports: [{ sha256: 'pass1' }, { sha256: 'pass2' }] } };
  return { manifest, actual };
}

test('a verified production payload with two matching launch reports is accepted', () => {
  const { manifest, actual } = fixture();
  verifyManifest(manifest, actual);
});

for (const [name, mutate] of [
  ['modified IPA', value => { value.ipaSha256 = 'another'; }],
  ['different commit', value => { value.source.commit = 'c'.repeat(40); }],
  ['dirty checkout', value => { value.source.dirty = true; }],
  ['missing embedded source provenance', value => { delete value.app.sourceCommit; }],
  ['different dependency lock', value => { value.lockSha256 = 'another'; }],
  ['modified check log', value => { value.checkSha256 = 'another'; }],
  ['modified smoke receipt', value => { value.smokeSha256 = 'another'; }],
  ['changed smoke test', value => { value.testSha256 = 'another'; }],
  ['development build', value => { value.smoke.configuration = 'Debug'; }],
  ['simulator-only bundle', value => { value.smoke.productionBundle = false; }],
  ['different tested JavaScript', value => { value.smoke.app.bundleSha256 = 'another'; }],
  ['different tested assets', value => { value.smoke.app.assetsSha256 = 'another'; }],
  ['only one launch pass', value => { value.smoke.reports.pop(); }],
  ['modified launch report', value => { value.reportHashes[1] = 'another'; }],
]) {
  test(`release gate rejects ${name}`, () => {
    const { manifest, actual } = fixture();
    mutate(actual);
    assert.throws(() => verifyManifest(manifest, actual));
  });
}

test('a skipped, failed, empty, or warning-bearing launch report cannot count as a pass', () => {
  const report = { e2eTest: 'qa-ios-release-launch', ok: true, passed: 5,
    steps: ['script', 'launch', 'await', 'idle', 'assert'].map(kind => ({ kind, status: 'pass' })) };
  assertSmokeReport(report);
  for (const mutate of [
    value => { value.ok = false; },
    value => { value.steps = []; },
    value => { value.steps[4].status = 'skipped'; },
    value => { value.steps[2].status = 'fail'; },
    value => { value.steps[3].reason = 'tree unreadable'; },
    value => { value.steps[3].warning = 'the screen could not be read'; },
    value => { value.steps[3].warnings = ['the screen could not be read']; },
    value => { value.steps[4].warning = smallMotion; },
    value => { value.steps[3].warning = smallMotion; value.steps[4].status = 'fail'; },
  ]) {
    const invalid = structuredClone(report);
    mutate(invalid);
    assert.throws(() => assertSmokeReport(invalid));
  }
});

test('a launch report passes when only a small spot on the settled screen was still moving', () => {
  const report = { e2eTest: 'qa-ios-release-launch', ok: true, passed: 5,
    steps: ['script', 'launch', 'await', 'idle', 'assert'].map(kind => ({ kind, status: 'pass' })) };
  report.steps[3].warning = smallMotion;
  assertSmokeReport(report);
  report.steps[4] = { kind: 'assert', status: 'fail', reason: 'no element matched' };
  assert.throws(() => assertSmokeReport(report), /assert \(fail\): no element matched/, 'the error names what went wrong');
});

test('release source validation rejects both uncommitted edits and untracked source', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'thumble-release-source-'));
  const git = args => execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
  try {
    git(['init']);
    writeFileSync(path.join(directory, 'app.js'), 'export const value = 1;\n');
    git(['add', '.']);
    git(['-c', 'user.name=Release Test', '-c', 'user.email=release@example.invalid', 'commit', '-m', 'fixture']);
    assert.equal(sourceIdentity(true, directory).dirty, false);
    writeFileSync(path.join(directory, 'extra.js'), 'untracked');
    assert.throws(() => sourceIdentity(true, directory), /clean committed/);
    rmSync(path.join(directory, 'extra.js'));
    writeFileSync(path.join(directory, 'app.js'), 'changed');
    assert.throws(() => sourceIdentity(true, directory), /clean committed/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});


test('Android launch reports are bound to their scenario and UI journeys fail closed', () => {
  const launch = {e2eTest:'qa-android-release-launch',ok:true,passed:5,steps:['script','launch','await','idle','assert'].map(kind=>({kind,status:'pass'}))};
  assertSmokeReport(launch,'qa-android-release-launch');
  assert.throws(()=>assertSmokeReport(launch));
  const journey = {e2eTest:'qa-setup-before-purchase',ok:true,passed:3,steps:['launch','tap','await'].map(kind=>({kind,status:'pass'}))};
  assertJourneyReport(journey,journey.e2eTest);
  for (const mutate of [r=>{r.ok=false;},r=>{r.steps=[];},r=>{r.steps[2].status='skipped';},r=>{r.steps[2].warning='unreadable';}]) {
    const invalid=structuredClone(journey);mutate(invalid);assert.throws(()=>assertJourneyReport(invalid,journey.e2eTest));
  }
});

test('a failed journey report names the failed steps and their recorded values', () => {
  const journey = {e2eTest:'qa-x',ok:false,passed:2,steps:[{kind:'launch',status:'pass'},{kind:'tap',status:'pass'},
    {kind:'assert',name:'landscape',status:'fail',reason:'orientation is portrait'}]};
  assert.throws(()=>assertJourneyReport(journey,'qa-x'), /every recorded requirement[^]*landscape \[assert\] status=fail reason="orientation is portrait"/);
});

test('a retry block that ran passes, but a failure inside it does not', () => {
  const journey = {e2eTest:'qa-x',ok:true,passed:4,steps:[{kind:'launch',status:'pass'},
    {kind:'when',status:'pass',reason:'condition met (visible id="tour-start")'},{kind:'tap',status:'pass'},{kind:'await',status:'pass'}]};
  assert.doesNotThrow(()=>assertJourneyReport(journey,'qa-x'));
  const failed=structuredClone(journey);failed.steps[2].status='fail';assert.throws(()=>assertJourneyReport(failed,'qa-x'));
  const odd=structuredClone(journey);odd.steps[1].reason='timed out';assert.throws(()=>assertJourneyReport(odd,'qa-x'));
  const other=structuredClone(journey);other.steps[2].reason='condition met';assert.throws(()=>assertJourneyReport(other,'qa-x'));
});
