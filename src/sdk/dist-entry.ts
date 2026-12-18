import { createRiskSDK } from './core/engine';
import type { RiskSDK, RiskSDKOptions } from './types';

declare global {
  interface Window {
    __XXF_NO_AUTO_INIT__?: boolean; __XXF_OPTIONS__?: RiskSDKOptions; __XXF_CREATE__?: (options?: RiskSDKOptions) => RiskSDK;
  }
}

if (typeof window !== 'undefined') {
  window.__XXF_CREATE__ = createRiskSDK;
  if (!window.__XXF_NO_AUTO_INIT__) {
    const userOpts = window.__XXF_OPTIONS__ ?? {};
    createRiskSDK({
      profile: 'production', allowDefaultSecret: userOpts.allowDefaultSecret ?? !userOpts.secretKey,
      autoMountFacade: true, mountGlobalShortcuts: true,
      ...userOpts, audio: { keepStreamAlive: false, ...(userOpts.audio ?? {}) }
    }).init();
  }
}

export { createRiskSDK };
