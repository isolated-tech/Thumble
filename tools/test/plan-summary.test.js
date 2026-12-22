import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manageSubscriptionURL, planSummary } from '../../apps/mobile/src/purchases/plan-summary.js';

const config = JSON.parse(readFileSync(new URL('../../config/monetization.json', import.meta.url)));
const active = { loaded: true, status: 'active', willRenew: true, inTrial: false };

test('plan summary names the plan and its state', () => {
  assert.equal(planSummary({ loaded: false }, config).label, 'Checking your plan…');
  assert.equal(planSummary({ loaded: true, status: 'free' }, config).label, 'No active plan');
  assert.match(planSummary({ ...active, productId: config.products.lifetime, expiresAt: null }, config).label, /^Lifetime · never expires$/);
  const now = Date.UTC(2026, 10, 29);
  const trial = planSummary({ ...active, productId: config.products.yearly, inTrial: true, expiresAt: now + 5 * 86_400_000 }, config, now);
  assert.match(trial.label, /free trial/);
  assert.equal(trial.total, config.trialDays);
  assert.equal(trial.filled, config.trialDays - 5);
});

test('only active subscriptions link to the store to manage them', () => {
  const yearly = { ...active, productId: config.products.yearly, expiresAt: Date.now() + 86_400_000 };
  assert.equal(manageSubscriptionURL(yearly, 'ios'), 'https://apps.apple.com/account/subscriptions');
  assert.match(manageSubscriptionURL(yearly, 'android'), /^https:\/\/play\.google\.com\/store\/account\/subscriptions\?sku=.+&package=com\.thumble\.android$/);
  assert.equal(manageSubscriptionURL({ ...active, productId: config.products.lifetime, expiresAt: null }, 'android'), '');
  assert.equal(manageSubscriptionURL({ loaded: true, status: 'free' }, 'ios'), '');
});

test('an Android subscription without an expiry is not shown as never expiring and can be managed', () => {
  const weekly = { ...active, platform: 'android', kind: 'subscription', productId: config.products.weekly, expiresAt: null, willRenew: true };
  const summary = planSummary(weekly, config);
  assert.equal(summary.label, 'Weekly');
  assert.equal(summary.detail, 'Renews automatically');
  assert.equal(planSummary({ ...weekly, willRenew: false }, config).detail, "Won't renew");
  assert.match(manageSubscriptionURL(weekly, 'android'), /^https:\/\/play\.google\.com\/store\/account\/subscriptions\?sku=.+&package=com\.thumble\.android$/);
});

test('Lifetime says never expires and has no manage page', () => {
  const lifetime = { ...active, platform: 'android', kind: 'lifetime', productId: config.products.lifetime, expiresAt: null };
  assert.match(planSummary(lifetime, config).label, /never expires/);
  assert.equal(manageSubscriptionURL(lifetime, 'android'), '');
});
