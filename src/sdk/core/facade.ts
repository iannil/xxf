import { SDK_VERSION, type FireyeModuleFacade, type RiskSDK } from '../types';

interface WindowWithFireye extends Window {
  __fyModule?: FireyeModuleFacade;
  getFyToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

interface MountedShortcuts {
  getFyToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

const installedShortcuts = new WeakMap<FireyeModuleFacade, MountedShortcuts>();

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
      const getFyTokenShortcut = (scene?: string) => sdk.getFyToken(scene);
      const getUidTokenShortcut = () => sdk.getUidToken();
      w.getFyToken = getFyTokenShortcut;
      w.getUidToken = getUidTokenShortcut;
      installedShortcuts.set(facade, {
        getFyToken: getFyTokenShortcut,
        getUidToken: getUidTokenShortcut
      });
    } else {
      installedShortcuts.set(facade, {});
    }
  }

  return facade;
}

export function uninstallGlobalFacade(expectedFacade?: FireyeModuleFacade): void {
  if (typeof window === 'undefined') return;
  const w = window as WindowWithFireye;
  if (!expectedFacade) {
    delete w.__fyModule;
    delete w.getFyToken;
    delete w.getUidToken;
    return;
  }

  if (w.__fyModule === expectedFacade) {
    delete w.__fyModule;
  }

  const shortcuts = installedShortcuts.get(expectedFacade);
  if (shortcuts) {
    if (shortcuts.getFyToken && w.getFyToken === shortcuts.getFyToken) {
      delete w.getFyToken;
    }
    if (shortcuts.getUidToken && w.getUidToken === shortcuts.getUidToken) {
      delete w.getUidToken;
    }
    installedShortcuts.delete(expectedFacade);
  }
}
