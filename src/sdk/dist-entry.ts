import { createRiskSDK } from './core/engine';
import type { RiskSDK, RiskSDKOptions } from './types';

declare const __XXF_BUILD_SECRET__: string | undefined;
declare const __XXF_BUILD_APP_KEY__: string | undefined;
declare const __XXF_BUILD_KEY_ID__: string | undefined;

declare global {
  interface Window {
    __XXF_NO_AUTO_INIT__?: boolean; __XXF_OPTIONS__?: RiskSDKOptions; __XXF_CREATE__?: (options?: RiskSDKOptions) => RiskSDK;
  }
}

const buildSecret = typeof __XXF_BUILD_SECRET__ === 'string' && __XXF_BUILD_SECRET__.length > 0 ? __XXF_BUILD_SECRET__ : undefined;
const buildAppKey = typeof __XXF_BUILD_APP_KEY__ === 'string' && __XXF_BUILD_APP_KEY__.length > 0 ? __XXF_BUILD_APP_KEY__ : undefined;
const buildKeyId = typeof __XXF_BUILD_KEY_ID__ === 'string' && __XXF_BUILD_KEY_ID__.length > 0 ? __XXF_BUILD_KEY_ID__ : undefined;

if (typeof window !== 'undefined') {
  window.__XXF_CREATE__ = createRiskSDK;
  if (!window.__XXF_NO_AUTO_INIT__) {
    const userOpts = window.__XXF_OPTIONS__ ?? {};
    const effectiveSecret = userOpts.secretKey ?? buildSecret;
    createRiskSDK({
      profile: 'production',
      ...(buildAppKey ? { appKey: buildAppKey } : {}),
      ...(buildKeyId ? { keyId: buildKeyId } : {}),
      ...(effectiveSecret ? { secretKey: effectiveSecret } : {}),
      allowDefaultSecret: userOpts.allowDefaultSecret ?? !effectiveSecret,
      autoMountFacade: true, mountGlobalShortcuts: true,
      ...userOpts, audio: { keepStreamAlive: false, ...(userOpts.audio ?? {}) }
    }).init();
  }
}

export { createRiskSDK };
