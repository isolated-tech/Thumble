// Build-time opt-in; keep the literal property access for Expo env inlining.
export const AI_CONTROLLER_GENERATOR_ENABLED = process.env.EXPO_PUBLIC_AI_CONTROLLER_GENERATOR_ENABLED === 'true';
export const E2E_RESET_ENABLED = process.env.EXPO_PUBLIC_E2E_RESET === 'true';
