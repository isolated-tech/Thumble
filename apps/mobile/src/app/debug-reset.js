import { useEffect } from 'react';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { E2E_RESET_ENABLED } from '../features';
import { initialSetup } from '../onboarding-core';
import { onboarding } from '../onboarding';
import { purchases } from '../purchases/store';

// Test builds only: `thumble://debug-reset` returns first-run setup to its start, so an e2e
// test begins on Welcome on every run. Add `?free=1` to act as a phone that got Thumble while it was free. Store builds leave the flag off and go straight home.
export default function DebugReset() {
  const { free } = useLocalSearchParams();
  useEffect(() => {
    if (!E2E_RESET_ENABLED) return;
    void purchases.setFreeInstall(free === '1').catch(() => {});
    void onboarding.update(initialSetup()).finally(() => router.replace('/'));
  }, [free]);
  return E2E_RESET_ENABLED ? null : <Redirect href="/" />;
}
