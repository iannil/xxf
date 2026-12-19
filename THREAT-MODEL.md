# XXF 威胁模型(Threat Model)

> 定位:零依赖浏览器指纹 SDK,专抓隐形 AI Agent,服务端无状态验证。本文如实说明每层防什么、不防什么;所有「生效」结论均有红队场景实证(`npm run redteam:browsers`,14 场景 = 11 攻击(含 3 灌料/熵稀释场景,洞已钉住)+ 2 人类化对照(鼠标 + 触屏)+ 1 洪泛对照(FPR 哨兵),活体门禁)。

## 1. 定位与前提

- **客户端签名,服务端无状态验证**:`secretKey` 在页面 bundle 内(client 端签 token),服务端用同一密钥(或 keyring)离线验证。这是无状态验证的前提,不是缺陷——它定义了 T3 对手的天花板。
- 所有 token 带 HMAC、nonce、scene/challenge/bind 绑定、时间窗(`maxAgeMs`)。

## 2. 对手分级

### T0 — 非篡改自动化(真实 SDK + 脚本输入)
红队矩阵逐层覆盖(env `auto.*` / 行为 `bh.*` / 轨迹 `sl.*` + 服务端重导):Playwright 高层 API、stealth 补丁、raw CDP、computer-use、表单填充、滑块规避(鼠标 `sl.no_approach`;touch `sl.synthetic_trail`(几何层),客户端与服务端 slCodes 一致)、DOM 级合成瞬移点击(`bh.cursor_teleport`)、人类化对照。灌料类攻击(approach-ring 填充 / pointer-ring 熵稀释)已被 `ring-stuffing-cdp`、`ring-stuffing-dom`、`entropy-dilution` 场景实测钉住为 PINNED HOLE(结局见 T2 矩阵与 §4)。`npm run redteam:browsers` 为活体门禁(14/14)。

### T1 — stealth 补丁
环境伪装(webdriver/plugins/UA/WebGL)→ `auto.proto_hook` 抓补丁自身原型钩子、`auto.headless_ua` 等;行为层独立于环境层成立(stealth 场景证明:环境洗白后 `bh.*` 仍命中)。

### T2 — 篡改客户端(主动伪造声明)
逐字段洗白矩阵(签名 payload 内伪造;判定语义见信任边界审计 spec 与 tests/laundering-matrix.test.ts):

| 判定 | 字段 |
|---|---|
| CAUGHT | `sl.distanceX`、`sl.completed`、`sl.humanScore`(大幅)、`sl.uniform_dt`(dtCv 门控)、`sl.no_approach`(环证据重导)、`sl.zero_movement`(mv 旗标)、跨 header(ts/scene/nonce/uid) |
| BOUNDED | `sl.humanScore` 小幅(±28 带宽)、`sl.dtCv` 伪造 ≥0.08、`approachRing` 伪造 |
| BOUNDED | `sl.isTouch` 伪报(true 使服务端 uniform-dt 复算跳过;但伪报 false 则照跑触发=CAUGHT,几何层恒不受影响——即 §4 touch 自适应残余) |
| PINNED HOLE | `approachRing` 灌料(∅ trusted / 非 trusted 皆可;喂入在节流与信任检查之前,tracker.ts:52 无信任门无限流)→ `sl.no_approach` 客户端声明与服务端重导同洗(净 −15,`ring-stuffing-cdp` 实证);pointerRing 熵稀释(96 个高熵 trusted move 填满 120 上限)→ `bh.low_pointer_entropy` 洗掉(净 −15,`entropy-dilution` 实证) |
| PINNED HOLE(带残余) | 同灌料走非 trusted DOM 合成 PointerEvent(`ring-stuffing-dom`)同样洗掉 `sl.no_approach`;但合成事件 movementX/Y=0 → 零移动证据链补位 `bh.untrusted_events`(35)+ `bh.zero_movement`(30)+ `sl.zero_movement`(20):洞轴净 −15(灌料 85 vs 不灌 100),全加权账净 +70(换码洞——洗码 15,残余码付 85) |
| ACCEPTED | `bh.bh` 行为摘要、`ua.am` 环境掩码、`ua.st` 采集器状态(纯环境事实,token 预算内不可验证) |

### T3 — 密钥提取者
可伪造一切签名内容。剩余约束全部是运营面:nonce 重放一次性、scene/challenge/bind 绑定、`maxAgeMs` 时间窗、部署方边缘限流、`enableCdpConsoleProbe: true` 高安全场景 opt-in。结构性改进(会话派生密钥,主密钥离开 bundle)为挂起路线。

## 3. mouse/touch 语义表

| 信号 | mouse | touch/pen | 原因与实证 |
|---|---|---|---|
| `sl.*` 轨迹运动学(synthetic trail / robotic-linear / instant-teleport) | ✅ | ✅ 同样生效 | 纯轨迹计算。`touch-drag-slider` 场景实证(v1.5.0 重锁):`sl.synthetic_trail` 客户端与服务端一致,服务端复算 anomalies `[synthetic-y-noise]`;`sl.uniform_dt` 已 mouse-only(见下行) |
| `sl.uniform_dt`(dt 均匀性) | ✅ mouse-only 信号 | ❌ v1.5.0 起门控 | 原理:mouse dt 手驱动(不规则)vs 脚本均匀 dt 可区分;touch dt 由合成器节拍驱动(~16.7ms 近均匀),真人与机器人在 dt 维度不可区分——真机形态 trail 实测触发(FP 修复)。touch 逃逸由几何层判决(synthetic trail / robotic-linear / instant-teleport) |
| `bh.cursor_teleport` / 零位移系(依赖 movementX) | ✅ | ❌ `!isTouchLike` 守卫跳过 | touch 无 movementX。非 trusted 合成指针(pointerType=mouse)瞬移(≤30ms 内 >320px)仍计入——`synthetic-tap` 场景实证 |
| `approachedBeforeDrag` | 环证据重导(`tracker.hasRecentApproach`) | claim=true(UX 语义) | 触屏无悬停相位:手指落屏即按下,按下前环为空;证据化会 FP 全部移动端真人 |
| `approachRing` 字段 | 快照(相对按下点,≤16 项) | `null`(声明回退) | 有意设计:写空数组会被服务端谓词判 false → 全量移动端真人误罚(见 spec `docs/superpowers/specs/2026-12-19-xxf-touch-audit-threat-model-design.md` §2.3) |
| 会话完成前提 | pointerup 常规到达 | 页面不得让浏览器抢走手势 | 拖动目标无 `touch-action: none` 时浏览器以滚动接管 → `pointercancel` 替代 `pointerup` → 会话永不结束、无 bh.sl。真实滑块必然设置该属性(否则移动端不可用);redteam touch 场景在场景内注入 |

## 4. 残余与路线

- BOUNDED 残余:伪造 dtCv ≥ 0.08 / 伪造过谓词环(需主动合成自洽数据,成本高于翻转布尔)。
- 灌料 PINNED HOLE(场景钉住,`ring-stuffing-cdp` / `entropy-dilution`):approachRing / pointerRing 喂入无 `ev.isTrusted` 门且先于限流(tracker.ts:52)——灌料可把 `sl.no_approach` / `bh.low_pointer_entropy` 净洗 −15;DOM 通道(`ring-stuffing-dom`)同洗 `no_approach` 但零移动残余码补位(洞轴 −15,全加权账 +70)。候选修复方向(**挂起用户决策,未实现**):证据环 / lastRaw 喂入加 `ev.isTrusted` 门(tracker 自身 `isRecentTouch` / `lastTouchTs` 信任门同款先例)+ 熵计算尾窗截尾;两修复各触发对应场景 forbidden 传感器变红 → 强制翻本表——但 `ring-stuffing-cdp`(trusted 通道)不在其覆盖内:trusted move 可穿过 isTrusted 门、该画像亦无熵码可复燃,需独立检测方向(如灌料速率/速度分析)方能翻红。
- touch 自适应合成残余:平滑曲率 y + 抖动 x + 均匀 dt 的 touch 机器人可逃脱 dt 系(已 mouse-only)与几何系检测——ACCEPTED-bounded,与 mouse 上伪造 dtCv ≥ 0.08 同级(需主动合成自洽数据)。
- ACCEPTED 残余:`bh.bh` 盲信任(原始事件流超 token 预算;客户端 tracker + 服务端 slider 重导分层覆盖主要画像)。
- 挂起路线:会话派生密钥(`sessionKey = HMAC(serverSecret, appKey ‖ 时间窗 ‖ nc)`,bundle 不含主密钥;收益在运营面——轮换/限流/观测——检测面提升有限,发 key 端点天然公开)。
