# XXF 威胁模型(Threat Model)

> 定位:零依赖浏览器指纹 SDK,专抓隐形 AI Agent,服务端无状态验证。本文如实说明每层防什么、不防什么;所有「生效」结论均有红队场景实证(`npm run redteam:browsers`,10 场景 = 8 攻击 + 2 人类化对照(鼠标 + 触屏),活体门禁)。

## 1. 定位与前提

- **客户端签名,服务端无状态验证**:`secretKey` 在页面 bundle 内(client 端签 token),服务端用同一密钥(或 keyring)离线验证。这是无状态验证的前提,不是缺陷——它定义了 T3 对手的天花板。
- 所有 token 带 HMAC、nonce、scene/challenge/bind 绑定、时间窗(`maxAgeMs`)。

## 2. 对手分级

### T0 — 非篡改自动化(真实 SDK + 脚本输入)
红队矩阵逐层覆盖(env `auto.*` / 行为 `bh.*` / 轨迹 `sl.*` + 服务端重导):Playwright 高层 API、stealth 补丁、raw CDP、computer-use、表单填充、滑块规避(鼠标 `sl.no_approach`;touch `sl.synthetic_trail`(几何层),客户端与服务端 slCodes 一致)、DOM 级合成瞬移点击(`bh.cursor_teleport`)、人类化对照。`npm run redteam:browsers` 为活体门禁(10/10)。

### T1 — stealth 补丁
环境伪装(webdriver/plugins/UA/WebGL)→ `auto.proto_hook` 抓补丁自身原型钩子、`auto.headless_ua` 等;行为层独立于环境层成立(stealth 场景证明:环境洗白后 `bh.*` 仍命中)。

### T2 — 篡改客户端(主动伪造声明)
逐字段洗白矩阵(签名 payload 内伪造;判定语义见信任边界审计 spec 与 tests/laundering-matrix.test.ts):

| 判定 | 字段 |
|---|---|
| CAUGHT | `sl.distanceX`、`sl.completed`、`sl.humanScore`(大幅)、`sl.uniform_dt`(dtCv 门控)、`sl.no_approach`(环证据重导)、`sl.zero_movement`(mv 旗标)、跨 header(ts/scene/nonce/uid) |
| BOUNDED | `sl.humanScore` 小幅(±28 带宽)、`sl.dtCv` 伪造 ≥0.08、`approachRing` 伪造 |
| BOUNDED | `sl.isTouch` 伪报(true 使服务端 uniform-dt 复算跳过;但伪报 false 则照跑触发=CAUGHT,几何层恒不受影响——即 §4 touch 自适应残余) |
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
- touch 自适应合成残余:平滑曲率 y + 抖动 x + 均匀 dt 的 touch 机器人可逃脱 dt 系(已 mouse-only)与几何系检测——ACCEPTED-bounded,与 mouse 上伪造 dtCv ≥ 0.08 同级(需主动合成自洽数据)。
- ACCEPTED 残余:`bh.bh` 盲信任(原始事件流超 token 预算;客户端 tracker + 服务端 slider 重导分层覆盖主要画像)。
- 挂起路线:会话派生密钥(`sessionKey = HMAC(serverSecret, appKey ‖ 时间窗 ‖ nc)`,bundle 不含主密钥;收益在运营面——轮换/限流/观测——检测面提升有限,发 key 端点天然公开)。
