export type Lang = 'zh' | 'en';

export const DICT = {
  zh: {
    docTitle: '小旋风 XXF — 浏览器指纹与风控实验室', title: '小旋风 XXF', subtitle: '零依赖浏览器指纹、跨探针一致性与反 AI Agent 风控实验室 (v1.1)',
    verdictTitle: '人机风控判定', verdictClean: '未检测到异常自动化、跨探针矛盾或合成轨迹特征，当前表现为真实用户交互。',
    verdictLabels: { HUMAN: '真人', SUSPICIOUS: '可疑', BOT_OR_AI: '疑似脚本 / AI' },
    statCdp: 'CDP', statSwGpu: '软件 GPU', statNoise: '噪点注入', statClean: '正常', statDetected: '命中',
    statTp: '瞬移', statNoApp: '无趋近点击', statCenter: '中心点击', statZeroMv: '零移动增量', statHold: '按住时长',
    btnResetBehavior: '重置行为',
    audioTitle: 'Web Audio 音频流', audioActiveTag: '占流中', audioOther: '当前状态：',
    audioRunning: '实时静音音频图运行中（未调用 close），用于复现 CoreAudio / 蓝牙占流行为。',
    audioSuspended: 'AudioContext 已被自动播放策略挂起，点击页面或右侧按钮即可唤醒采样。',
    audioClosed: 'AudioContext 已显式关闭，系统音频流已释放。',
    btnResume: '唤醒', btnRelease: '释放音频流', btnReinit: '重新初始化',
    sliderTitle: '滑块轨迹采集', sliderSub: '拖动滑块至虚线框内，实时记录 (x, y, t) 并注入下一次风控 Token。',
    btnSimBot: '模拟线性脚本', btnSimNoise: '模拟加噪脚本', btnReset: '重置目标', canvasHint: '拖动滑块或点击上方按钮绘制轨迹',
    mHuman: '真人评分', mDur: '耗时 / 采样', mJitter: 'Y 抖动 / 零增量', mAnom: '对齐 / 异常', aligned: '已对齐', missed: '未对齐', none: '无',
    tokenTitle: '风控 Token 签发与联合验签', btnGen: '生成参数', decoderTitle: 'HMAC-SHA256 + verifyRiskHeaders 反解器',
    btnDecXxf: '反解 XXF', btnDecBh: '反解 BH', btnDecUid: '反解 UID', btnVerifyBundle: '联合验签', btnDecCustom: '反解输入',
    tokenPh: '粘贴 XXF1! / BH1! / UID1. Token...', btnCopy: '复制', copied: '已复制', copyFail: '复制失败',
    validPrefix: '验签通过', invalidPrefix: '无效', verifyPass: '联合验签通过', verifyFail: '联合验签拒绝',
    probesTitle: '设备与浏览器探针', readySuffix: '就绪',
    mUid: '设备 UID (128-bit 抗漂移)', mHash: '综合指纹哈希', mBehavior: '交互遥测', mFacade: '全局挂载', details: '查看详情', mounted: '已挂载', unmounted: '未挂载'
  },
  en: {
    docTitle: 'XXF — Browser Fingerprinting & Anti-Bot Lab', title: 'XXF Risk Lab', subtitle: 'Zero-dependency browser fingerprinting, cross-collector consistency & anti-AI Agent SDK (v1.1)',
    verdictTitle: 'Risk Verdict', verdictClean: 'No automation, cross-collector contradiction, or synthetic kinematics detected.',
    verdictLabels: { HUMAN: 'HUMAN', SUSPICIOUS: 'SUSPICIOUS', BOT_OR_AI: 'BOT / AI' },
    statCdp: 'CDP', statSwGpu: 'SW GPU', statNoise: 'Farbling', statClean: 'clean', statDetected: 'detected',
    statTp: 'Teleports', statNoApp: 'No-Approach', statCenter: 'Center Clicks', statZeroMv: 'Zero MoveXY', statHold: 'Click Hold',
    btnResetBehavior: 'Reset Behavior',
    audioTitle: 'Web Audio Stream', audioActiveTag: 'STREAM ACTIVE', audioOther: 'Status: ',
    audioRunning: 'Silent realtime graph is active (unclosed) to reproduce CoreAudio / Bluetooth stream hold.',
    audioSuspended: 'AudioContext suspended by autoplay policy. Click anywhere or press Resume.',
    audioClosed: 'AudioContext closed explicitly; hardware audio stream released.',
    btnResume: 'Resume', btnRelease: 'Release Audio', btnReinit: 'Re-init SDK',
    sliderTitle: 'Slider Kinematics', sliderSub: 'Drag the handle into the dashed slot to record (x, y, t) into the next risk token.',
    btnSimBot: 'Sim Linear Bot', btnSimNoise: 'Sim Noise Bot', btnReset: 'Reset', canvasHint: 'Drag slider or click a simulation button to plot trajectory',
    mHuman: 'Human Score', mDur: 'Duration / Cadence', mJitter: 'Y-Jitter / Zero MoveXY', mAnom: 'Align / Anomalies', aligned: 'Aligned', missed: 'Missed', none: 'none',
    tokenTitle: 'Token Issuer & Bundle Verifier', btnGen: 'Generate', decoderTitle: 'HMAC-SHA256 + verifyRiskHeaders Inspector',
    btnDecXxf: 'Decode XXF', btnDecBh: 'Decode BH', btnDecUid: 'Decode UID', btnVerifyBundle: 'Verify Bundle', btnDecCustom: 'Decode Input',
    tokenPh: 'Paste any XXF1! / BH1! / UID1. token...', btnCopy: 'Copy', copied: 'Copied', copyFail: 'Failed',
    validPrefix: 'HMAC+CRC32 VALID', invalidPrefix: 'INVALID', verifyPass: 'BUNDLE VERIFIED', verifyFail: 'BUNDLE REJECTED',
    probesTitle: 'Device & Browser Probes', readySuffix: 'ready',
    mUid: 'Device UID (128-bit Stable)', mHash: 'Composite Hash', mBehavior: 'Behavior', mFacade: 'Global Facade', details: 'Inspect JSON', mounted: 'mounted', unmounted: 'unmounted'
  }
} as const;

export type Copy = (typeof DICT)[Lang];
const KEY = '__xxf_demo_lang';
export function getInitialLang(): Lang {
  try { const s = localStorage.getItem(KEY); if (s === 'zh' || s === 'en') return s; } catch { /* ignore */ }
  return typeof navigator !== 'undefined' && /^en\b/i.test(navigator.language || '') ? 'en' : 'zh';
}
export function saveLang(lang: Lang): void { try { localStorage.setItem(KEY, lang); } catch { /* ignore */ } }
