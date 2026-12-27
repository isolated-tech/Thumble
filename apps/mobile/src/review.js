import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as StoreReview from 'expo-store-review';
import app from '../app.json';
import { connection } from './connection';
import { createReviewPrompt } from './review-core';

const key = 'thumble.review-prompt.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const review = createReviewPrompt({
  storage: { read: () => SecureStore.getItemAsync(key, options), write: json => SecureStore.setItemAsync(key, json, options) },
  version: app.expo.version,
  available: StoreReview.isAvailableAsync,
  request: StoreReview.requestReview,
  // Still connected with controls unlocked: a player fixing a dropped link or a locked controller isn't asked.
  clear: () => AppState.currentState === 'active' && connection.snapshot().phase === 'connected' && connection.accessSnapshot()?.pro === true,
});
AppState.addEventListener('change', phase => { if (phase === 'background') review.left(); });
