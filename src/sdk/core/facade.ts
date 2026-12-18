import { SDK_VERSION, type FireyeModuleFacade, type RiskSDK } from '../types';

interface WindowWithFireye extends Window {
  __fyModule?: FireyeModuleFacade;
  getFyToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

export function installGlobalFacade(sdk: RiskSDK, mountShortcuts = true): FireyeModuleFacade {
  const facade: FireyeModuleFacade = {
    version: SDK_VERSION,
    getFyToken: (scene?: string) => sdk.getFyToken(scene),
    getUidToken: () => sdk.getUidToken(),
    getRiskParams: (scene?: string) => sdk.getRiskHeaders(scene),
    getSnapshot: () => sdk.getSnapshot(),
    resumeAudio: () => sdk.resumeAudio(),
    releaseAudio: () => sdk.releaseAudio(),
    destroy: () => sdk.destroy()
  };

  if (typeof window !== 'undefined') {
    const w = window as WindowWithFireye;
    w.__fyModule = facade;
    if (mountShortcuts) {
      w.getFyToken = (scene?: string) => sdk.getFyToken(scene);
      w.getUidToken = () => sdk.getUidToken();
    }
  }

  return facade;
}

export function uninstallGlobalFacade(): void {
  if (typeof window === 'undefined') return;
  const w = window as WindowWithFireye;
  delete w.__fyModule;
  delete w.getFyToken;
  delete w.getUidToken;
}
