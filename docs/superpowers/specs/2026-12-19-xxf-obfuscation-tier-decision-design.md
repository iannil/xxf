# XXF 风控 SDK — 混淆档位决策(控制流平坦化是否转正)设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认;第九轮④,用户选定「全量实测后按预注册标准裁决」;①②已落 v1.9.0,③真机 FPR 另立待设备)
- 影响面:`scripts/build.mjs`(仅转正分支:obfuscated target 默认翻转 + `--profile=fast` 逃生口)、`.github/workflows/ci.yml`(两分支均预计零改动——build:all 自动吃新默认)、README ×2、THREAT-MODEL.md(新 ADR 节)、package.json;**`src/` 零改动、`fastObfuscate` 实现零改动、红队/e2e 场景定义零改动**
- 前置:生产就绪审计硬清单④。现状:快档(自研 RC4 字符串表 + hex 标识符,~2ms)是一切消费方的默认(npm `./obfuscated`、红队门禁、e2e 桌面流、verify:obfuscated);hardened 档(`--profile=hardened`,javascript-obfuscator 控制流平坦化 0.65 + 死代码注入 0.25 + rc4 字符串 0.85 + splitStrings 8 + transformObjectKeys,es2019)**从未被任何 CI 门禁跑过**。

## 1. 问题陈述

审计结论:默认混淆档是「入门级」RE 阻力;控制流平坦化档已存在但从未实证。三个未回答的问题构成决策缺口:

1. hardened 产物**能否过现有全部门禁**(从没跑过——转正的硬前置);
2. hardened 的**体积/构建成本**实际多少(教科书数字不可信);
3. 两档的 **RE 暴露面差异**实际多大(启发式表格 vs 实测攻击)。

本 arc 用测量回答三问,按预注册判据裁决。**判据不满足 ≠ arc 失败**:「维持快档 + 数据理由」与「转正」是同等合法的两个产出分支。

## 2. 度量矩阵(Task 1)

- 双档构建各 3 次取中位:`build:all -- --clean`(快档)与 `--profile=hardened`;记录构建耗时、`dist/obfuscated/xxf.min.js` raw + gzip。
- `verify:obfuscated` 双档各跑一次。
- 数据表写入决策文档;README 体积徽章欠账(v1.2 起陈旧,终审 DEFER)以本次实测回填销账。

## 3. 门禁矩阵(Task 2,转正硬前置)

hardened 产物落 `dist/obfuscated` 后:

- 红队 `redteam:browsers`:**14/14,锁码零漂移**——控制流平坦化不改变事件语义,任何场景码漂移 = 判据不满足(合法分支,非 STOP);红队 harness 自身崩溃/产物无法加载 = 工具链 STOP。
- `e2e:browsers`:**24/24**(桌面 obfuscated 流 + touch 流)。
- `bench:detection` 确认不受影响(bench 吃 plain IIFE `xxf.iife.js`,记录确认一行)。
- 快档对照:同样门禁照常绿(隔离「产物档位」变量)。

## 4. RE 探针协议(Task 3,决策核心证据)

攻击者视角约束:只有 bundle 文件,无源码、无 map。固定预算:**每档 ≤ 15 次 rea 逆向工具调用**。目标:定位 ring-stuffing 按压谓词代码 + 三个阈值常量(**400ms 窗 / 100ms settle / dtCv 0.35**)。

三档记录(每档 transcript:动作序列 / 发现 / 命中数 / 调用数):

| 档 | 预期 | 记录意义 |
| --- | --- | --- |
| plain (`xxf.es.js` + shipped map) | source map 即时全命中 | 实证「plain+map = RE 免费」(接受的事实) |
| 快档 obfuscated | RC4 表解回后字符串/标识符暴露,控制流仍直读 | 当前默认的真实暴露面 |
| hardened obfuscated | 平坦化 + 死代码注入后控制流不可直读 | 候选档的真实暴露面 |

终点判定:三阈值 + 谓词位置**全命中 / 部分命中 / 未命中**。transcript 进决策文档附录(动作与发现如实记录,不美化)。

## 5. 预注册裁决与落地(Task 4)

**转正判据(全部满足才转正)**:

1. hardened 红队 14/14 零漂移;
2. hardened e2e 24/24;
3. `verify:obfuscated` 双档通过;
4. hardened gzip ≤ 2× 快档 gzip(数值 §2 实测后填入决策文档);
5. RE 探针:hardened 暴露面实质小于快档(定性,transcript 为证)。

**任一不满足 → 「维持快档」分支**(build 零改动;`--profile=hardened` 文档化为高摩擦部署可选档)——合法产出,决策文档写明数字理由。

**转正分支落地**:build.mjs obfuscated target 默认 `legacyObfuscator = true`,新增 `--profile=fast` 逃生口保留快档;CI 零改动(build:all 自动吃新默认,红队/e2e/verify 门禁自动开始消费 hardened 产物——转正的意义所在);npm plain 面零改动。

**两分支共同产出**:

- THREAT-MODEL 新节「混淆档位决策 ADR(2026-12-19)」:判据表 + 实测数据(§2/§3)+ RE 探针附录(§4)+ 诚实边界——混淆是 T3 **入门级阻力**;平坦化提高的是攻击者**定制规避的边际成本**,不改变任何信任边界;plain+map 发布使 RE 免费是接受的事实。
- README ×2:档位说明(默认档是什么、可选档怎么开、何时选);测试计数不变(零 src 改动);体积徽章回填。
- `package.json` `1.9.0 → 1.10.0`。

## 6. 门禁与 STOP

`npm test`(178 不变)、`npm run typecheck`、`npm run build:all -- --clean`(裁决后最终形态)、红队 14/14(最终形态产物)、`bench:detection`(FPR 0/11、TPR 15/15 不变)、e2e 24/24,push 盯 CI。

**STOP(仅工具链灾难,与判据分支严格区分)**:javascript-obfuscator 产出损坏 bundle 导致 verify 因工程原因失败、红队/e2e harness 自身无法加载或崩溃、探针工具链不可用。判据数字不满足走裁决分支,不 STOP。

## 7. 非目标(Non-goals)

- 不写新混淆器、不改 `fastObfuscate`、不动 javascript-obfuscator 配置菜单(现有 hardened 配置即为被测对象)。
- 不启用 selfDefending / 反调试 / 域名锁(既有 false 取舍保持;运行时对抗是另一个 arc 的事)。
- 不改 plain sdk 的 source map 发布策略(记录为接受事实;收紧它是独立挂起决策)。
- 不动红队/e2e 场景定义与锁码;`src/` 零改动。
