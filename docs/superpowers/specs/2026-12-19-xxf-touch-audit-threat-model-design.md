# XXF 风控 SDK — Touch 路径实测审计与威胁模型文档设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认,用户选定 A「touch 实测审计」+ C「THREAT-MODEL.md」;B「会话派生密钥」挂起为独立未来项)
- 影响面:`scripts/redteam-browser.mjs`(新增 2 场景)、`THREAT-MODEL.md`(新建)、两份 README、版本号
- 前置:信任边界审计(`2026-12-19-xxf-trust-boundary-audit-design.md`)遗留的 touch 分支

## 1. 问题陈述与设计修正

信任边界审计时发现 touch 是系统性轻追踪面:`approachedBeforeDrag` 对 touch 免费声明 true(slider.ts `isTouch ? true : ...`),引擎只为 mouse 写环证据,tracker 的 teleport/零位移画像被 `!isTouchLike` 守卫(tracker.ts,movementX 在 touch 上不存在)。

**设计修正(对原候选 A 的降级)**:原设想「把 approach 环证据扩展到 touch」经 UX 推演否决——触屏没有悬停相位,真人手机用户手指落屏即按下,按下前环通常为空;强推环证据会 FP 掉全部移动端真人。`isTouch ? true` 是 UX 正确语义而非疏漏。因此本设计采用项目一贯的红队方法论:**先测量(redteam 场景实测 touch 面的真实覆盖),后决策(预注册规则),必文档化(touch 语义表)**。不预先为未证实的洞造机制。

## 2. 红队新增场景(2 个,测量先行)

### 2.1 `touch-drag-slider` — CDP trusted touch 拖动

CDP `Input.dispatchTouchEvent` 对现有 harness 滑块执行 touchStart → 若干 touchMove → touchEnd。调度采用与 `slider-evasion` 同款的**规避画像**(uniform dt 节奏 + 线性 X),目的是实测运动学层对 touch 轨迹是否同样生效。CDP touch 事件产生真实 DOM pointer 事件(`pointerType='touch'`),现有页面接线(pointerdown/move/up)天然接住,session 走 touch 语义。

**预注册校准规则**(按既有 observed-both-runs + kinematics-semantic 标准):

- touch 轨迹的运动学层(uniform-dt、synthetic-y-noise、robotic-linear、instant-teleport、dtCv 门控)对 touch **同样生效**——若场景实测 `≥ SUSPICIOUS` 且 `sl.*` 命中,touch 面由轨迹层覆盖成立:场景以实测码入列钉住,**不做证据扩展**。
- 若实测 `HUMAN` 或零 `sl.*` → 证实 touch 拖动真有洞:停下升级报告,候选扩展按洞的形状另行设计(如 touch 专属节奏码),不预先实现。

### 2.2 `synthetic-tap` — DOM 级非 trusted 合成事件

页面内 `element.dispatchEvent(new PointerEvent(...))`(isTrusted 恒 false,典型 DOM 级 bot 手法)执行无接近的瞬移点击。

**已知防御链(预期,由场景钉成门禁)**:tracker 的 `isRecentTouch` 只认 `ev.isTrusted`(tracker.ts:41)→ 合成 touch 不置位 → checkApproached 落到 `hasRecentApproach` 环谓词;合成 mouse 瞬移则 `dt<=30 && dist>320` 分支计数 teleport(tracker.ts 无需 movementX)。预期 `bh.no_approach_once` / `bh.cursor_teleport` 类码命中;以实测为准按校准规则入列。

### 2.3 approachRing 对 touch 维持 null(决策记录)

touch 会话 `approachRing: null` 维持 v1.3.0 现状:声明回退 + UX 依据(无悬停相位)+ FP 分析(移动端真人按下前环为空,若写空数组服务端谓词必判 false → 全量移动端真人误罚)。写进 spec 与 THREAT-MODEL 的 touch 语义表,标记为**有意设计**。

## 3. THREAT-MODEL.md(新建,中文为主英文术语)

结构:

1. **定位与前提** — 客户端签名 + 服务端无状态验证;`secretKey` 在 bundle 内是该模型的前提而非缺陷,T3 对手由此定义。
2. **对手分级** —
   - T0 非篡改自动化:真实 SDK + 脚本输入 → 红队 7+2 场景逐层覆盖(env `auto.*` / 行为 `bh.*` / 轨迹 `sl.*` + 服务端重导)
   - T1 stealth 补丁:环境伪装 → `proto_hook`/`headless_ua` 等,行为层独立于环境层(scenario 2 的分层证明)
   - T2 篡改客户端:主动伪造声明 → 洗白矩阵(CAUGHT / BOUNDED / ACCEPTED 表,自 audit spec 产品化)
   - T3 密钥提取者:可伪造一切 → 仅剩部署方运营限制(nonce 重放、scene 绑定、maxAge、边缘限流、`enableCdpConsoleProbe` 高安全 opt-in)
3. **证据/声明矩阵** — v1.3.0 矩阵的文档化(每行:字段、判定、依据)。
4. **mouse/touch 语义表** — 哪些码 mouse-only(teleport 系,依赖 movementX)、哪些 touch 同样覆盖(trail 运动学系)、原因(touch UX 无悬停相位、无 movementX);`approachRing: null` 决策及其 FP 分析。
5. **残余与路线** — dtCv/环伪造 BOUNDED、`bh.bh` 盲信任 ACCEPTED、会话派生密钥模式挂起项(简述 + 收益/局限如实标注)。

两份 README 各加一行链接(`THREAT-MODEL.md`)。

## 4. 版本与门禁

- 版本 `1.3.0 → 1.4.0`(新增红队场景 = minor)。
- README 计数/badge 以 `npm test` 实际输出更新;红队场景数若在 README 中有引用,一并同步。
- 门禁:`npm test`、`typecheck`、`build:all --clean`、`redteam:browsers`(预期 9/9,校准按预注册规则)、`bench:detection`(FPR 0%/TPR 14/14),push 盯 CI。

## 5. 非目标(Non-goals)

- 不把 approach 环证据扩展到 touch(§2.3,FP 论证否决)。
- 不预设 touch 场景的校准结论——按预注册规则由实测决定;出洞则升级而非就地造机制。
- 不改 tracker 的 `!isTouchLike` 守卫(除非场景实测出洞且升级后用户批准)。
- 不动已校准的 7 个场景与 harness 既有接线(新场景自身如需最小接线,独立添加)。
- 不实现会话派生密钥(挂起项,仅在 THREAT-MODEL 路线中引用)。
