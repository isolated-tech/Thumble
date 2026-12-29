import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { installApp } from '../mobile/ios-smoke.mjs';

function setup(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'thumble-smoke-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'output');
  mkdirSync(output);
  writeFileSync(path.join(output, 'xcodebuild.log'), 'log');
  const build = folder => {
    const app = path.join(folder, 'Build/Products/Release-iphonesimulator/Thumble.app');
    mkdirSync(app, { recursive: true });
    writeFileSync(path.join(app, 'main.jsbundle'), 'built');
    return app;
  };
  return { dir, output, build, derived: path.join(output, 'derived-data') };
}
const installed = app => readFileSync(path.join(app, 'main.jsbundle'), 'utf8');

test('a clean-source build keeps the app and logs, not its DerivedData', t => {
  const { output, build, derived } = setup(t);
  assert.equal(installed(installApp({ output, build })), 'built');
  assert.equal(existsSync(derived), false);
  assert.equal(existsSync(path.join(output, 'xcodebuild.log')), true);
});

test('a failed build leaves no DerivedData and still reports its error', t => {
  const { output, build, derived } = setup(t);
  assert.throws(() => installApp({ output, build: folder => { build(folder); throw new Error('xcodebuild failed'); } }), /xcodebuild failed/);
  assert.equal(existsSync(derived), false);
  assert.equal(existsSync(path.join(output, 'xcodebuild.log')), true);
});

test('a --derived-data folder is kept for the next run', t => {
  const { dir, output, build } = setup(t);
  const derivedData = path.join(dir, 'shared');
  assert.equal(installed(installApp({ output, build, derivedData })), 'built');
  assert.equal(existsSync(path.join(derivedData, 'Build')), true);
});

test('an --allow-dirty build and a prebuilt app are kept', t => {
  const { dir, output, build, derived } = setup(t);
  installApp({ output, build, allowDirty: true });
  assert.equal(existsSync(path.join(derived, 'Build')), true);
  const simApp = build(path.join(dir, 'prebuilt'));
  installApp({ output, simApp, allowDirty: true, build: () => assert.fail('must not build') });
  assert.equal(existsSync(simApp), true);
});
