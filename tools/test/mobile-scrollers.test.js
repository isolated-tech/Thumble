import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Mitigation for the Android IndexOutOfBoundsException in ReactClippingViewManager.addView:
// every ScrollView/FlatList must opt out of Android view clipping.
const root = new URL('../../apps/mobile/src/', import.meta.url).pathname;
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.jsx?$/.test(e.name) ? [join(dir, e.name)] : []);

test('every ScrollView and FlatList disables removeClippedSubviews', () => {
  let seen = 0;
  for (const file of files(root)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/<(ScrollView|FlatList)\b([^>]*)/g)) {
      seen++;
      assert.match(m[2], /removeClippedSubviews=\{false\}/, `${file}: <${m[1]}> needs removeClippedSubviews={false}`);
    }
  }
  assert.ok(seen > 0);
});
