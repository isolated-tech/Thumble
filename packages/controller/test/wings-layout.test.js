import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptLayout, assertProfile, consolePortProfile, hasStandardGeometry, isWingsViewport, validateLayout, wingsFrames, wingsGlance, xboxProfile } from '../src/index.js';

// Usable controller canvases in logical points (safe area and 8 pt margins taken off).
const openDuo = { width: 935, height: 652 };
const closedDuo = { width: 662, height: 446 };
const slabPhone = { width: 916, height: 430 };

const overlaps = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

test('only a large, nearly square canvas gets Wings', () => {
  assert.equal(isWingsViewport(openDuo), true);
  assert.equal(isWingsViewport(closedDuo), false);
  assert.equal(isWingsViewport(slabPhone), false);
  assert.equal(isWingsViewport({ width: 0, height: 0 }), false);
});

test('Wings covers every standard control and passes layout checks on an open Duo', () => {
  assert.deepEqual(Object.keys(wingsFrames).sort(), xboxProfile.controls.map(control => control.id).sort());
  const { profile, wings } = adaptLayout(xboxProfile, openDuo);
  assert.equal(wings, true);
  assert.deepEqual(validateLayout(profile, openDuo).errors, []);
  assert.deepEqual(profile.mappings, xboxProfile.mappings);
  assertProfile(profile);
});

test('the crease and the glance cards stay clear of controls', () => {
  const crease = { x: 0.47, y: 0, width: 0.06, height: 1 };
  for (const [id, frame] of Object.entries(wingsFrames)) {
    assert.equal(overlaps(frame, crease), false, `${id} sits on the crease`);
    for (const card of Object.values(wingsGlance)) assert.equal(overlaps(frame, card), false, `${id} covers a glance card`);
  }
});

test('remaps and names travel with the controls; placed controls are left alone', () => {
  const renamed = structuredClone(xboxProfile);
  renamed.controls.find(control => control.id === 'a').customLabel = 'Jump';
  renamed.mappings.find(mapping => mapping.controlId === 'a').outputs = ['b'];
  const { profile, wings } = adaptLayout(renamed, openDuo);
  assert.equal(wings, true);
  assert.equal(profile.controls.find(control => control.id === 'a').customLabel, 'Jump');
  assert.deepEqual(profile.mappings.find(mapping => mapping.controlId === 'a').outputs, ['b']);

  const moved = structuredClone(xboxProfile);
  moved.controls.find(control => control.id === 'a').frame.x = 0.7;
  assert.equal(hasStandardGeometry(moved), false);
  assert.equal(adaptLayout(moved, openDuo).profile, moved);
  assert.equal(adaptLayout(consolePortProfile, openDuo).wings, hasStandardGeometry(consolePortProfile));
});

test('closing the Duo returns the standard geometry unchanged', () => {
  const { profile, wings } = adaptLayout(xboxProfile, closedDuo);
  assert.equal(wings, false);
  assert.equal(profile, xboxProfile);
});
