import type { CollectorId } from '../types';

export { collectNavigator } from './navigator';
export { collectScreen } from './screen';
export { collectCanvas } from './canvas';
export { collectWebGL } from './webgl';
export { collectFonts } from './fonts';
export { collectPlugins } from './plugins';
export { collectMediaCodecs } from './mediaCodecs';
export { collectWebRTC } from './webrtc';
export { collectMediaDevices } from './mediaDevices';
export { collectAutomation } from './automation';
export { createRealtimeAudioCollector } from './audio';

export const STABLE_UID_COLLECTORS: readonly CollectorId[] = [
  'navigator',
  'screen',
  'canvas',
  'webgl',
  'fonts',
  'mediaCodecs',
  'audio'
] as const;
