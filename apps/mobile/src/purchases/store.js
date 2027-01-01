import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { requireOptionalNativeModule } from 'expo-modules-core';
import config from '../../../../config/monetization.json';
import app from '../../app.json';
import { createPurchaseStore } from './core';

const native = requireOptionalNativeModule('TappingPurchases');
const playedKey = 'thumble.has-played.v1';
const freeInstallKey = 'thumble.free-install.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const store = createPurchaseStore(native, config, fetch, {
  platform: Platform.OS, version: app.expo.version,
  playedStorage: { read: () => SecureStore.getItemAsync(playedKey, options), write: value => SecureStore.setItemAsync(playedKey, value, options) },
  freeInstallStorage: { read: () => SecureStore.getItemAsync(freeInstallKey, options), write: value => SecureStore.setItemAsync(freeInstallKey, value, options) },
});
let initialized = false;
export const purchases = {
  ...store,
  initialize(connection) {
    store.attach(connection);
    if (initialized) return;
    initialized = true;
    void store.loadPlayed();
    void store.loadFreeInstall();
    native?.addListener('purchaseChanged', () => { void store.refresh(); });
    AppState.addEventListener('change', phase => { if (phase === 'active') void store.refresh(); });
    void store.refresh();
  },
};
