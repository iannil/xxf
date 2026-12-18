import { SDK_VERSION, type RiskSDK, type XxfModuleFacade } from '../types';

interface WindowWithXxf extends Window {
  __xxfModule?: XxfModuleFacade;
  getXxfToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

interface MountedShortcuts {
  getXxfToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

const installedShortcuts = new WeakMap<XxfModuleFacade, MountedShortcuts>();

export function installGlobalFacade(sdk: RiskSDK, mountShortcuts = true): XxfModuleFacade {
  const facade: XxfModuleFacade = {
    version: SDK_VERSION,
    getXxfToken: (scene?: string) => sdk.getXxfToken(scene),
    getUidToken: () => sdk.getUidToken(),
    getRiskParams: (scene?: string) => sdk.getRiskHeaders(scene),
    getSnapshot: () => sdk.getSnapshot(),
    resumeAudio: () => sdk.resumeAudio(),
    releaseAudio: () => sdk.releaseAudio(),
    destroy: () => sdk.destroy()
  };

  if (typeof window !== 'undefined') {
    const w = window as WindowWithXxf;
    w.__xxfModule = facade;
    if (mountShortcuts) {
      const getXxfTokenShortcut = (scene?: string) => sdk.getXxfToken(scene);
      const getUidTokenShortcut = () => sdk.getUidToken();
      w.getXxfToken = getXxfTokenShortcut;
      w.getUidToken = getUidTokenShortcut;
      installedShortcuts.set(facade, {
        getXxfToken: getXxfTokenShortcut,
        getUidToken: getUidTokenShortcut
      });
    } else {
      installedShortcuts.set(facade, {});
    }
  }

  return facade;
}

export function uninstallGlobalFacade(expectedFacade?: XxfModuleFacade): void {
  if (typeof window === 'undefined') return;
  const w = window as WindowWithXxf;
  if (!expectedFacade) {
    delete w.__xxfModule;
    delete w.getXxfToken;
    delete w.getUidToken;
    return;
  }

  if (w.__xxfModule === expectedFacade) {
    delete w.__xxfModule;
  }

  const shortcuts = installedShortcuts.get(expectedFacade);
  if (shortcuts) {
    if (shortcuts.getXxfToken && w.getXxfToken === shortcuts.getXxfToken) {
      delete w.getXxfToken;
    }
    if (shortcuts.getUidToken && w.getUidToken === shortcuts.getUidToken) {
      delete w.getUidToken;
    }
    installedShortcuts.delete(expectedFacade);
  }
}
