import { createRiskSDK, decodeToken, encodeToken } from '../src/sdk';

export const FORGE_KEY = 'launder-matrix-secret';
export type RiskHeadersLike = Record<string, string>;

export async function makeForgedHeaders(
  slOverrides: Record<string, unknown>,
  nc: string,
  payloadOverrides: Record<string, unknown> = {}
): Promise<RiskHeadersLike> {
  const sdk = createRiskSDK({
    appKey: 'gate-app', profile: 'production', secretKey: FORGE_KEY,
    autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
  }).init();
  const headers = sdk.getRiskHeaders('checkout');
  const decBh = decodeToken<Record<string, unknown>>(headers['xxf-bh'], FORGE_KEY);
  const forgedBh = encodeToken('BH', {
    ...decBh.payload!, nc, ...payloadOverrides,
    sl: { anomalies: [], approachedBeforeDrag: true, ...((decBh.payload!.sl as Record<string, unknown>) ?? {}), ...slOverrides }
  }, FORGE_KEY);
  await sdk.destroy();
  return { 'xxf-ua': headers['xxf-ua'], 'xxf-bh': forgedBh };
}
