import { SDK_VERSION, type RiskSDK, type TokenContext, type XxfModuleFacade } from '../types';

type WinXxf = Window & { __xxfModule?: XxfModuleFacade; getXxfToken?: (s?: string, ctx?: TokenContext) => string; getUidToken?: () => string };
const ownedMap = new WeakMap<XxfModuleFacade, { xxf?: (s?: string, ctx?: TokenContext) => string; uid?: () => string }>();

export function installGlobalFacade(sdk: RiskSDK, mountShortcuts = true, exposeSnapshot = true): XxfModuleFacade {
  const facade: XxfModuleFacade = {
    version: SDK_VERSION,
    getXxfToken: (s, ctx) => sdk.getXxfToken(s, ctx),
    getUidToken: () => sdk.getUidToken(),
    getRiskParams: (s, ctx) => sdk.getRiskHeaders(s, ctx),
    getCompactHeaders: (s, ctx) => sdk.getCompactHeaders(s, ctx),
    ...(exposeSnapshot ? { getSnapshot: () => sdk.getSnapshot() } : {}),
    resetBehavior: () => sdk.resetBehavior(),
    clearSliderReport: () => sdk.clearSliderReport(),
    resumeAudio: () => sdk.resumeAudio(),
    releaseAudio: () => sdk.releaseAudio(),
    destroy: () => sdk.destroy()
  };
  if (typeof window !== 'undefined') {
    const w = window as WinXxf;
    w.__xxfModule = facade;
    if (mountShortcuts) {
      const xxf = (s?: string, ctx?: TokenContext) => sdk.getXxfToken(s, ctx), uid = () => sdk.getUidToken();
      w.getXxfToken = xxf; w.getUidToken = uid;
      ownedMap.set(facade, { xxf, uid });
    } else ownedMap.set(facade, {});
  }
  return facade;
}

export function uninstallGlobalFacade(expectedFacade?: XxfModuleFacade): void {
  if (typeof window === 'undefined') return;
  const w = window as WinXxf;
  if (!expectedFacade) { delete w.__xxfModule; delete w.getXxfToken; delete w.getUidToken; return; }
  if (w.__xxfModule === expectedFacade) delete w.__xxfModule;
  const owned = ownedMap.get(expectedFacade);
  if (!owned) return;
  if (owned.xxf && w.getXxfToken === owned.xxf) delete w.getXxfToken;
  if (owned.uid && w.getUidToken === owned.uid) delete w.getUidToken;
  ownedMap.delete(expectedFacade);
}
