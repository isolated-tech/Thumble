import test from 'node:test';
import assert from 'node:assert/strict';
import { centreGap, xboxProfile } from '../src/index.js';

const band = { y: 50, height: 32 };

test('the gap between LB and RB is off-centre in the default layout', () => {
  // Closed iPhone Duo cover screen canvas.
  const gap = centreGap(xboxProfile, { width: 646, height: 446 }, band);
  assert.ok(gap);
  assert.equal(Math.round(gap.x), Math.round(0.32 * 646 + 8));
  assert.equal(Math.round(gap.x + gap.width), Math.round(0.6 * 646 - 8));
  // A pill centred on the canvas (half-width 92) would reach past RB's edge.
  assert.ok(646 / 2 + 92 > 0.6 * 646);
});

test('controls outside the band do not narrow it', () => {
  const gap = centreGap(xboxProfile, { width: 900, height: 400 }, { y: 300, height: 10 });
  assert.ok(gap && gap.width > 0);
  assert.ok(centreGap(xboxProfile, { width: 900, height: 400 }, { y: 1000, height: 10 })?.width === 900);
});

test('a control over the centre leaves no gap', () => {
  const profile = { ...xboxProfile, controls: [{ id: 'x', type: 'button', label: 'X', frame: { x: 0.45, y: 0, width: 0.1, height: 0.5 } }] };
  assert.equal(centreGap(profile, { width: 800, height: 400 }, band), null);
  assert.equal(centreGap(profile, { width: 0, height: 0 }, band), null);
});
