import { useEffect } from 'react';
import { Redirect, router } from 'expo-router';
import { E2E_RESET_ENABLED } from '../features';
import { initialSetup } from '../onboarding-core';
import { onboarding } from '../onboarding';

// Test builds only: `thumble://debug-reset` returns first-run setup to its start, so an e2e
// test begins on Welcome on every run. Store builds leave the flag off and go straight home.
export default function DebugReset() {
  useEffect(() => {
    if (!E2E_RESET_ENABLED) return;
    void onboarding.update(initialSetup()).finally(() => router.replace('/'));
  }, []);
  return E2E_RESET_ENABLED ? null : <Redirect href="/" />;
}
