# GitReceipt 计划评估与本地实施计划（v0.1-lite）

> **文档状态**：P0 正式实施基线（评审与定稿日期：2026-12-18）
> **规范依据**：[docs/RFC-v0.1.md](./RFC-v0.1.md)（原代号 `gitprint`，已正式定名为 **`GitReceipt`**；优先级：`§12 补充 §11 > §10 > §9 > §1–§8`，且本计划针对实测平台变更与规范冲突作出工程定稿）。
> **当前仓库形态**：组织私有开发仓库（`gitreceipt/gitreceipt`，归属已占位的 GitHub Org `https://github.com/gitreceipt`），所有包在 P0 验收前保持 `"private": true`。

---

## 一、计划总体评估结论

### 1.1 架构收敛评估（优点与可行性）
- **收敛方向高度正确**：从 RFC 初稿的全量架构（每条 PR 独立 Sigstore Bundle + OTS 比特币锚定 + 浏览器端 WebCrypto 验真页 + web-flow GPG）收敛到 **v0.1-lite（P0 静态主页卡片 + P1 单次签名 Ledger Head 与离线快照验证，P2 冻结至 v0.2）**，大幅降低了冷启动复杂度、Sigstore 公共实例负载与双端密码学实现风险，同时完整保留了向 v0.2 无损演进的数据结构。
- **核心护城河成立**：孤儿分支 `gitreceipt-data`、零 PAT、`github-hosted` OIDC + 固定 SHA Reusable Workflow、P1 准入机制（P0 仅作线索、增量先验旧 Head 与全量叶子再继承）共同形成了闭环的防自造假与零污染设计。

### 1.2 开工前必须处理的硬阻断与实测修正（4 项）
以下 4 项基于 2026-12-18 对 npm、`actions/runner`、`github/docs`、Sigstore TUF 及 GitHub API 的实测核验，直接覆盖 RFC 原文对应条款：

| # | 严重度 | RFC 原文 | 2026-12-18 实测结果 | 必须采用的工程修正 |
|---|---|---|---|---|
| **B1** | **阻断** | §9.3 指定 `.github/actions/runner/action.yml` 使用 `runs.using: 'node20'` | GitHub Actions 已于 **2026-09-23** 移除 Node 20（`actions/runner` v2.338.2+ 仅内置 `NODE24_VERSION="24.24.0"`，`metadata-syntax` 仅保留 `node24`） | 强制改为 **`runs.using: 'node24'`**；`esbuild` 打包目标 `node24`；本地开发与 CLI 固定 `engines.node >= 22.22.2` |
| **B2** | **阻断** | 假设可在私有开发仓直接测试公开主页 `MiohalationM/MiohalationM` 的 Reusable Workflow | `github/docs` 明确规定：`public` 仓库**只能**调用 `public` 仓库的 Reusable Workflow 与 Action；私有仓库即使开启跨仓 Access 也仅允许同账号/同组织下的其他 **`private`** 仓库调用。实测 `MiohalationM/MiohalationM` 为 `public` | 私有开发期（P0）使用**同仓测试**或新建一个**私有沙箱调用仓**（如 `gitreceipt/gitreceipt-test-private` 并开启私有仓 Access）；对公开主页实测前须将 `gitreceipt/gitreceipt` 设为公开 |
| **B3** | **高危** | §10.1 标注 `【实施前核实】` `@sigstore/sign` 对 Rekor v2 与 TSA 的支持 | `@sigstore/sign@5.1.3` / `@sigstore/verify@4.1.5` 支持 Bundle v0.3、Rekor v1/v2 与 RFC 3161 TSA，但：① 要求 `node ^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`；② 顶层 `sigstore@5.0.3` 未加载 `SigningConfig`（硬编码 Rekor v1 且无 TSA）；③ `@sigstore/sign@5.1.3` 存在 Rekor v2 超时 `Math.min(timeout \|\| 5000, 20000)` 缺陷；④ Fulcio V2 OID `.9`（Build Signer URI）**包含 `https://github.com/` 前缀** | `signer.ts` 直接使用 `@sigstore/tuf`（读取 `signing_config.v0.2.json`）+ `bundleBuilderFromSigningConfig` 并显式传 `timeout: 20000`；`algorithm-policy.json` 校验 `.9` 时规范化/包含 `https://github.com/` 前缀 |
| **B4** | **已解决** | §10.9 / §11.7 命名冻结 Gate | 实测 `github.com/gitprint` 已被占用，而 **`gitreceipt`** 在 GitHub / npm / `.dev`（RDAP）三端全绿 | 已定名为 **`GitReceipt`**，并完成 GitHub Org `https://github.com/gitreceipt` 占位与私有仓 `gitreceipt/gitreceipt` 迁移；全栈标识统一为 `gitreceipt`、`@gitreceipt/*`、`gitreceipt-data`、`https://gitreceipt.dev/*` |

### 1.3 其他 `【实施前核实】` 实测回填
1. **GitHub 60 天 `schedule` 自动停用机制（§10.4）**：
   - 官方文档仅说明公开仓库 60 天无仓库活动会自动停用定时工作流（状态变为 `disabled_inactivity`），未明确保证向非默认孤儿分支 `gitreceipt-data` 推送由 `GITHUB_TOKEN` 触发的提交能重置计时；第三方伪提交保活 Action（如 `keepalive-workflow`）已有被 GitHub 封禁先例。
   - **裁决**：坚守零污染原则（绝不向 `main` 推伪提交）与最小权限（默认模板不加 `actions: write`）。保留 30 天孤儿分支心跳，公开后启动真实 61 天静默公开测试仓作为**发版后非阻塞后台观察**；`doctor` 检测工作流 `state === 'disabled_inactivity'` 并输出 `gh workflow enable gitreceipt.yml` 恢复指引。
2. **GitHub GraphQL API 与 `.diff` 实测边界**：
   - `GITHUB_TOKEN` 在 Actions 中配额为 **1,000 GraphQL 点/小时/仓库** 与 **1,000 REST 请求/小时/仓库**；≥500 PR 首次回溯拉 `.diff` 会消耗超半数 REST 配额，因此断点续传除 10 分钟软超时外，必须结合 `x-ratelimit-remaining` 安全水位提前落盘。
   - `mergedBy` 为可空 `Actor`（含 `User | Bot | Mannequin | Organization | EnterpriseUserAccount`，仅前 4 种有 `databaseId`，已删账号为 `null`）；`mergeCommit` 也可为 `null`。Schema 均须兼容可空。
   - REST `GET /repos/{owner}/{repo}/pulls/{num}` 配合 `Accept: application/vnd.github.diff` 与网页 `.diff` 实测 **SHA-256 逐字节一致**，且超限（300 文件 / 20,000 行 / 1 MB）会确定性返回 **`HTTP 406`**。统一走 `api.github.com` REST 接口：406 记 `diffStatus: 'too_large'`（非致命），404/410/451 记 `unavailable`，429/5xx 触发退避或中止本次发布。
   - GraphQL `nodes(ids: [...])` 实测上限为 **100 个 ID**（50 批安全），且遇到已删/私有节点时返回 HTTP 200 + `data.nodes[i] = null` **同时携带顶层 `errors: [{ type: "NOT_FOUND", path: ["nodes", i] }]`**。GraphQL 客户端绝不能见到非空 `errors` 就整体抛错，须放行指定路径的 `NOT_FOUND`/`FORBIDDEN` 再经轻量 REST `GET /repos/{owner}/{repo}` 区分 404（`private_or_deleted`）、451（`dmca_blocked`）与 5xx（`api_error`）。
3. **GitHub `web-flow.gpg` 密钥实测（§9.4 & §10.7，P2 留档）**：
   - 实测 `https://github.com/web-flow.gpg` 仅含 **两把 RSA 密钥、零把 Ed25519 密钥**（纠正了 §9.4 的假设）：
     - 历史密钥（已过期 `2024-01-16`）：`RSA-2048`（Key ID `4AEE18F83AFDEB23`，FP `5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23`）
     - 现役密钥（无过期时间）：`RSA-4096`（Key ID `B5690EEEBB952194`，FP `968479A1AFF927E37D1A566BB5690EEEBB952194`）
   - P2 启用 GPG 佐证时策略表登记 `rsa-2048-pgp` 与 `rsa-4096-pgp`。

---

## 二、RFC 规范冲突与架构死锁的工程定稿

针对 RFC §1–§12 多轮修订遗留的 8 处冲突/缺口，在编码前作如下明确裁决（所有模块严格遵守）：

### 2.1 `recordsMerkleRoot` 叶子编码与 `head.json` 结构
- **冲突点**：§11.5 同时引用 §10.3（对 32 字节原始摘要建树）与 §10.5（对 `JCS({"recordId":...,"leafDigest":...})` UTF-8 字节建树），且未定义空树根、大小写与排序比较器。
- **定稿**：
  1. `leafDigest = lowercase_hex(SHA-256(UTF8(JCS(statement))))`。
  2. Merkle 叶子输入 `d = UTF8(JCS({ leafDigest, recordId }))`（绑定 `recordId` 防替换攻击，且 P2 新增单条 `bundle` 时不破坏 `leafDigest`）。
  3. 排序规则：按 `recordId` 的 ASCII / UTF-16 码元升序（`a < b ? -1 : a > b ? 1 : 0`），**禁止**使用 `localeCompare`。
  4. RFC 6962 §2.1 树形：`MTH([]) = SHA-256("")`；`MTH([d]) = SHA-256(0x00 || d)`；`MTH(D[n]) = SHA-256(0x01 || MTH(D[0:k]) || MTH(D[k:n]))`（`k` 为小于 `n` 的最大 2 的幂）。
  5. `ledger/head.json` 统一采用包络结构 `{ schema, canonicalization: "rfc8785", bundle }`，`prevHeadDigest = lowercase_hex(SHA-256(UTF8(JCS(prevHead.bundle))))`（首版为 `null`）。

### 2.2 In-toto Statement v1 `subject.digest` 合规补全
- **问题**：in-toto v1 要求 `subject[].digest` 非空。原 RFC 中 Ledger Head 未写 `digest`，且 PR 在 `diffStatus` 为 `too_large` / `unavailable` 时为空对象。
- **定稿**：
  - Ledger Head：`subject: [{ name: "gitreceipt:ledger:<userId>", digest: { sha256: "<recordsMerkleRoot>" } }]`。
  - PR Statement：当 `diffStatus === "hashed"` 时填 `{ sha256, sha384, sha3_256 }`；当 `diffStatus` 为 `too_large` / `unavailable` 时回退为 `{ gitCommit: mergeCommitSha ?? headCommitSha }`（标准 in-toto 算法名），并将 `mergeCommitSha` 类型定义为 `string | null`。

### 2.3 签名证明域与非签名辅助域严格拆分（解决 §11.4 vs §12.1 冲突）
- **冲突点**：§11.4 将 `OPEN`/`CLOSED` 写入 `ledger/index.json`，但 `head.json` 签名覆盖 `indexSha256` 与 `manifestSha256`，违背 §12.1“OPEN / CLOSED 统计单列，不进入证明索引或签名树”的要求，也会导致非签名统计变化触发无谓重签或校验失败。
- **定稿**：将 `gitreceipt-data/ledger/` 严格拆分为两个边界清晰的域：
  - **签名证明域（受 `head.json` 覆盖）**：
    - `ledger/head.json`（P1 起产出）
    - `ledger/manifest.json`（仅含已采集/已存证 MERGED 统计、`attestationMode`、`syncState`、`displayFilters`、`policyVersion`，**不含**未合并统计）
    - `ledger/index.json`（证明索引：仅含通过准入的 MERGED 记录；v0.1-lite 保持单文件以确保 `indexSha256` 语义单一）
    - `ledger/leaves.json`（P1 起产出，与 `recordsMerkleRoot` 一一对应）
    - `ledger/records/<node_id>.json`（仅含 MERGED 记录）
    - `ledger/tombstones/<node_id>.json`（P1 起产出）
    - `ledger/snapshot-bundle.json`（P1 起产出，由上述签名证明域生成的离线证据包，见 §2.7）
  - **非签名辅助域（不进入 `head.json` 摘要或 Merkle 树）**：
    - `ledger/stats-only.json`（存放外部 `OPEN`/`CLOSED` PR 元数据及派生合并率、合并耗时中位数）
    - `ledger/retained-unverified.json`（存放 P0→P1 升级期间因上游 404/私有无法通过 API 重核、且无历史签名的记录，不计入已存证计数）

### 2.4 新鲜度、心跳与静态卡片语义（解决 §10.4 vs §12.2 冲突）
- **冲突点**：静态 SVG 不会在 45 天后自行变成 Stale；§10.4 规定 30 天心跳仅改 `manifest` + `head.json` 会导致 SVG 上显示的同步日期停滞。
- **定稿**：
  - 静态 SVG 仅展示 **`Synced YYYY-MM-DD`**（回溯未完成时展示 **`Backfilling X/Y`**），不宣称静态图会自行过期。
  - **30 天心跳提交同步重新渲染 `cards/*.svg`**（刷新 `Synced YYYY-MM-DD` 与 `<desc>` 中的 `headSeq`/摘要前 8 位）。
  - 45 天 Stale 告警严格归属动态工具（`gitreceipt doctor`、`gitreceipt verify` 及 P2 验证页）。

### 2.5 破解双提交锁哈希（`C_bundle` + `C_release`）的 Day-2 自验死锁与架构抽离
- **死锁点**：
  1. §9.3 将 `C_release` SHA 写入**下一版** `algorithm-policy.json`，但 §12.1 要求 v0.1.0 采集器在第二天运行前先验证第一天由 `C_release` 签出的 `head.json`——由于构建 `C_bundle` 时 `C_release` 尚未产生，v0.1.0 会将自己前一天签出的 Head 拒判为 `unknown_collector`！同理，v0.1.0 CLI `verify` 也无法验证 v0.1.0 产物。
  2. §11.7 将 `@sigstore/verify` 放在 `packages/cli`，但 §12.1 要求 `packages/collector` 也要执行完整的前一版 Head 验签与全量叶子重算。
- **定稿**：
  1. **新增内部共享包 `packages/verifier-node`（P1）**：封装 `@sigstore/verify`、OIDC 5 项声明校验、策略检查、全量 Statement 重算与 RFC 6962 核验，供 `packages/collector` 与 `packages/cli` 共同复用；`packages/protocol` 继续保持 100% 零 Node 依赖。
  2. **采集器自信任规则（无循环依赖且密码学等价）**：增量校验前一版 `head.json` 时，若其 `job_workflow_sha` 命中内置 `algorithm-policy.json`（`active`/`deprecated`）**或**严格等于本次运行由 GitHub 签发的 OIDC Token 中的 `job_workflow_sha`（且 `job_workflow_ref` 匹配官方 `workflowRefPrefix` 且未被策略表 `revoked`），即视为受信任采集器。未来若某版本被吊销，新版本自身 SHA 不同且策略表标为 `revoked`，可立即拒绝旧版。
  3. **发布流水线三步无循环闭环**：
     - `C_bundle`：编译确定性 `.github/actions/runner/dist/index.js` 提交，触发 `verify-reproducible` 在干净 Runner 复现比对。
     - `C_release`（打标 `vX.Y.Z`）：更新 `.github/workflows/sync.yml` 指向 `@C_bundle_sha`。
     - 发布 CLI 与回写策略：`release.yml` 读取刚打标的 `C_release_sha`，在打包 npm 时注入 `packages/cli` 的内嵌版本元数据（同时服务于 `init` 的固定 SHA 与 `verify` 对本版 `C_release_sha` 的内置信任），执行 `npm publish --provenance`；随后提交 `C_policy` 将 `C_release_sha` 归档至 `algorithm-policy.json` 供后续版本继承。

### 2.6 `retract` 与 §12.1 增量验签的协作机制（消除撤回死锁）
- **死锁点**：本地 `gitreceipt retract <id>` 删除 `records/<id>.json` 并写入 `tombstones/<id>.json` 后，若下次增量同步仅从磁盘 `records/` 重算旧树，会因缺少被撤回文件而误报篡改并锁死账本。
- **定稿**：
  - `retract` **只**删除 `ledger/records/<id>.json` 并写入 `ledger/tombstones/<id>.json`（含 `previousLeafDigest`），**不修改** `head.json`、`leaves.json`、`index.json`、`manifest.json`。
  - 下次增量同步时，采集器将 `ledger/tombstones/` 分为两组：
    - **已生效墓碑**（`recordId ∉ prevLeaves`）：参与校验 `prevHead.tombstonesSha256`。
    - **待生效墓碑**（`recordId ∈ prevLeaves`）：凭其 `previousLeafDigest` 补全旧叶集合，与其他磁盘 `records/*.json` 实时重算的叶子一起验证 `prevHead.recordsMerkleRoot`；验真通过后，正式从新树移除该记录并在新 `head.json` 中纳入该墓碑。
  - 若某旧叶既无磁盘 `records/<id>.json` 又无对应墓碑，或磁盘 `statement` 重算哈希不匹配，立即中止发布并保留旧产物。

### 2.7 离线可下载证据包规范（补全 §12.2）
- **定稿**：
  - **路径与格式**：每次 P1 成功发布时，在孤儿分支同步生成确定性纯文本 JSON 文件 `ledger/snapshot-bundle.json`（相对 `.zip`/`.tar.gz` 具备极佳 Git Delta 压缩率、零二进制仓库膨胀、无需解压依赖；500 条 PR 约 1.2 MB）。
  - **内容**：`{ schema, format: "snapshot", generatedAt, head, manifest, index, leaves, tombstones, records }`（仅包含签名证明域；**严禁**内嵌 Sigstore Trust Root 或 `algorithm-policy.json`）。
  - **与 `export` 的区分**：`npx gitreceipt export <recordId>` 输出单条证明包（`format: "single-record"`，含 `head`、目标 `record`、`leafIndex`、`treeSize`、`merklePath`）。`gitreceipt verify <target>` 统一支持本地目录、`snapshot-bundle.json`、单条导出文件与 `<username>`，始终使用验证器自带的独立信任根与策略表，并输出明确声明：“该记录属于指定已签快照（不声称其为最新版或覆盖全部贡献）”。
  - **README 入口**：P0 阶段在 `<!-- GITRECEIPT:START/END -->` 内展示 `<picture>`（可链至 `gitreceipt-data` 分支视图）；P1 阶段在卡片下方增加克制链接指向 raw `ledger/snapshot-bundle.json`（文案为 *Download offline snapshot*，不写“已备份”），`init` 输出明确提示用户另存至 GitHub 之外。

### 2.8 `sync.yml` 输入白名单、过滤口径与 RFC 笔误勘误
- **输入白名单（GitHub `workflow_call` 仅支持 `string | number | boolean`）**：
  - `theme` (`'github' | 'swiss' | 'terminal'`, default `'github'`)
  - `min_stars` (number >= 0, default `0`)
  - `top_repos` (number 1–20, default `5`，仅控制代表仓库展示条数，不影响总数统计)
  - `exclude_self_merged` (boolean, default `true`)
  - `exclude_repo_ids` (comma-separated numeric ID string, default `""`)
  - `include_stats_only` (boolean, default `true`)
  - `show_stats` (boolean, default `false`)
- **`isFork` 冲突裁决**：依 §11.3 协议中立原则，采集层**不**按 `isFork` 丢弃外部 PR（大量真实开源项目为 Fork），仅将 `repository.isFork` 作为客观事实字段记录。
- **过滤披露**：严格区分 `collectedCount`（P0）/ `attestedCount`（P1）/ `retainedUnverifiedCount`（P1）/ `shownCount`；只要 `shownCount < activeTotal`，卡片角落必现过滤条件小字（单测强制断言）。
- **VerificationReport 扩展**：在保留单条 `VerificationReport`（§10.11）的基础上，新增 `SnapshotVerificationReport` 包装结构，并将 `ledger.headStatus` 扩展支持 `'invalid_signature' | 'merkle_mismatch' | 'manifest_mismatch' | 'tombstones_mismatch'`。
- **RFC 文本勘误记录**：[docs/RFC-v0.1.md](./RFC-v0.1.md) 第 733 行末尾残留评审批注文本（`\t2\t数据默认存在你自己的 GitHub 仓库里...`），第 827 行“第十一节（VerificationReport）”实为“第十节第 11 条”。

---

## 三、已锁定决策（2026-12-18 确认定稿）

以下 5 项关键决策已全部由项目所有者拍板锁定，作为 P0 与 P1 编码执行的硬约束：

1. **决策 1（选 A）— 私有开发期 E2E 测试**：P0 开发阶段保持 `gitreceipt/gitreceipt` 为私有仓，采用**同仓测试 + 私有沙箱调用仓**（如 `gitreceipt/gitreceipt-test-private` 并开启组织私有仓 Actions Access）完成 L1 验收，准备挂公开主页前再将 `gitreceipt/gitreceipt` 设为公开。
2. **决策 2（已定名并占位）— 品牌与永久标识冻结**：
   - 品牌与仓库：**`GitReceipt`**，永久 GitHub 仓库 **`gitreceipt/gitreceipt`**（Org `https://github.com/gitreceipt` 已占位 ✅）；
   - npm 包名：`gitreceipt`（CLI）与 `@gitreceipt/*`（内部工作区包）；
   - Schema URI 域名：`https://gitreceipt.dev/*`；
   - 孤儿数据分支：`gitreceipt-data`；README 注入标记：`<!-- GITRECEIPT:START -->` / `<!-- GITRECEIPT:END -->`；工作流文件：`.github/workflows/gitreceipt.yml`。
3. **决策 3（选 A）— 离线证据包格式**：P1 每次成功发布生成确定性纯文本 JSON **`ledger/snapshot-bundle.json`**（对 Git Delta 压缩友好、零二进制仓库膨胀、断网直接核验免解压）。
4. **决策 4（选 A）— 60 天静默停摆策略**：坚持零污染（绝不碰 `main` 分支）与最小权限（默认模板不加 `actions: write`），采用 **30 天孤儿分支心跳（含重渲 SVG）+ `gitreceipt doctor` 检测 `disabled_inactivity` 并输出 `gh workflow enable` 恢复指引**。**61 天真实静默测试调整为公开上线后的非阻塞后台观察项，绝不阻塞 P0/P1 开发与发版**（发版验收用模拟时钟单测覆盖 50 天周期）。
5. **决策 5（选 A）— 发布提交签名流**：采用**维护者本地签名提交/Tag + CI 自动执行 `verify-reproducible` 与 `npm publish --provenance`**，无需维护额外 GitHub App 私钥。

---

## 四、Monorepo 架构与工作区规划

```text
gitreceipt/
├── .github/
│   ├── actions/runner/            # P0: node24 内部 Action + esbuild 确定性单文件 dist/index.js
│   └── workflows/
│       ├── ci.yml                 # P0: PR/push 类型检查、构建、单测
│       ├── sync.yml               # P0/P1: 官方不可变 Reusable Workflow
│       └── release.yml            # P1: C_bundle -> verify-reproducible -> C_release -> npm provenance
├── packages/
│   ├── protocol/                  # P0/P1: 纯 TS 同构核（零 Node 依赖，lib: ES2023+DOM, types: []）
│   ├── renderer/                  # P0: 纯函数静态双色 SVG 渲染器（github / swiss / terminal）
│   ├── collector/                 # P0/P1: GraphQL 采集、Diff 哈希、孤儿分支原子提交、P1 签发
│   ├── verifier-node/             # P1 新增: 共享 Node 验真引擎（@sigstore/verify + 账本核验）
│   └── cli/                       # P0/P1: npx gitreceipt (init / doctor / verify / export / archive / retract)
├── docs/
│   ├── RFC-v0.1.md                # 原始 RFC 归档（含修订 I–IV）
│   ├── IMPLEMENTATION_PLAN.md     # 本文档：评估结论与分阶段实施计划
│   ├── protocol-v0.1.md           # P1: 面向第三方实现者的协议规范（含 Trust Assumptions & Non-Goals）
│   └── llms-install.md            # P0/P1: 面向 AI Agent 的零歧义自动安装协议
└── apps/verifier/                 # P2 冻结（v0.2 实施，当前不建）
```

**工具链基线（已落地验证）**：
- Node.js `>= 22.22.2`（本地 `v22.24.0`，GitHub Actions `node24` `24.24.0`）
- 包管理：`corepack` + `pnpm@12.30.1`
- 语言与测试：TypeScript `~7.0.2`（strict ESM `NodeNext`）、Vitest `^5.1.2`
- 计划新增核心运行时依赖：
  - `packages/protocol`：`zod`、`@noble/hashes`（严禁引入 Node 专属包）
  - `packages/collector`：`esbuild`（构建期确定性打包）；P1 增加 `@sigstore/sign`、`@sigstore/tuf`、`@sigstore/bundle`、`@gitreceipt/verifier-node`
  - `packages/verifier-node`（P1）：`@sigstore/verify`、`@sigstore/tuf`、`@sigstore/bundle`

---

## 五、分阶段实施路线图（WBS）

### Stage 0：工作区、Git 与私有仓库基线（已完成）
- [x] 初始化本地 Git 仓库（`main` 分支）并归档 [docs/RFC-v0.1.md](./RFC-v0.1.md)
- [x] 完成 RFC 四轮修订交叉评审与 2026 外部生态实测核验
- [x] 搭建 `pnpm@12.30.1` + TypeScript 7 Monorepo 骨架并通过 `clean` / `typecheck` / `build` / `test`
- [x] 写入本地实施计划 [docs/IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md)
- [x] 创建 GitHub 私有仓库并迁移至永久组织 `gitreceipt/gitreceipt`（已占位 `https://github.com/gitreceipt`）

---

### Stage 1（P0 / L1）：零污染静态主页卡片与采集发布闭环

**目标**：交付零 PAT、不污染 `main` 分支、失败不覆盖旧图、支持 `stats-only` 与过滤披露的端到端可用版本。

#### 1.1 协议核与数据结构（`packages/protocol`）
- 定义并导出 Zod Schema + JSON Schema：
  - `RecordEnvelopeV01`（`statement` + 可选 `bundle`）、`InTotoStatementV1`（PR 载荷含 `mergedBy`、`authorAssociation`、`repository.createdAt`/`isFork`、`gitObjects`、`captureMode`、`diffStatus`）
  - `ManifestV01`（含 `attestationMode: 'p0-collected' | 'p1-attested'`、`syncState`、`stats`、`displayFilters`、`policyVersion`）
  - `ProofIndexEntryV01`（仅 MERGED）、`StatsOnlyLedgerV01`（`OPEN`/`CLOSED` + 派生统计）、`RetainedUnverifiedV01`
  - `LeavesFileV01`、`TombstoneV01`、`LedgerHeadEnvelopeV01`、`SnapshotBundleV01`、`SingleRecordExportV01`
  - `AlgorithmPolicyV01`（支持 `active`/`deprecated`/`revoked`、多 `workflowRefPrefix`、规范化 Fulcio `.9` 前缀）与 `SyncWorkflowInputsSchema`
- 实现并单测验证核心原语（纯 TS，零 Node 依赖）：
  - `canonicalize.ts`：严格 RFC 8785（JCS）序列化（覆盖 IEEE-754 `-0`/浮点数、Unicode 转义、UTF-16 键排序测试向量）
  - `hash.ts`：基于 `@noble/hashes` 的 `sha256` / `sha384` / `sha3_256` 异构多哈希
  - `merkle.ts`：RFC 6962 §2.1 构树、空树根、单叶/奇数叶/2^k/非 2^k 审计路径生成与校验

#### 1.2 纯函数静态双色 SVG 渲染器（`packages/renderer`）
- 契约输入 `RenderInput`：`manifest`、`proofIndex`、可选 `statsOnly`、可选 `headMeta`（`headSeq` + 摘要前 8 位）、主题配置与 `displayFilters`。
- 安全与平台硬约束：纯静态自包含 SVG，严格 XML 转义 + 控制字符/bidi 过滤 + CJK/Emoji 安全宽度截断；**严禁** `<script>`、`<foreignObject>`、事件属性、外链字体或远程资源。
- 业务规则：
  - 成对生成 `summary-light.svg` 与 `summary-dark.svg`；提供 `github`（默认）、`swiss`、`terminal` 3 套主题。
  - 主指标文案固定为 **External Merged PRs**；展示 Top N 外部仓库与上游状态（`archived` / `公开不可访问` 标记）。
  - 同步日期展示 `Synced YYYY-MM-DD`（回溯未完显示 `Backfilling X/Y`）；`<desc>` 写入同步与 Head 摘要信息。
  - **强制过滤披露**：只要 `shownCount < activeTotal`（含 `min_stars`、`exclude_self_merged`、`exclude_repo_ids` 生效），角落必现低噪过滤条件标注。
  - 仅在 `show_stats: true` 时渲染合并率与合并耗时中位数，并附“含未签名数据”标注。
- 单测覆盖：XML 解析合法性、XSS 注入防御、过滤披露强制断言、`show_stats` 开关口径。

#### 1.3 P0 采集引擎与孤儿分支发布（`packages/collector`）
- **输入与身份锁定**：拒绝外部传入用户名；强制通过 `github.repository_owner_id` 定位目标用户并校验 `accountType === 'User'`；硬编码 `https://api.github.com`。
- **GraphQL 二分切片回溯 + 增量同步**：
  - 首次按年份切分 `author:<login> is:pr is:merged is:public created:YYYY-MM-DD..YYYY-MM-DD`，`issueCount > 900` 自动二分至满足分页上限。
  - 增量查询使用 `updated:>=`（48 小时重叠窗口），对 `include_stats_only: true` 同步抓取 `OPEN`/`CLOSED` 元数据写入 `stats-only.json`（仅在 `state`/`additions`/`deletions`/`title` 变化时触发更新）。
  - 兼容 `mergedBy: null`（含全部 `Actor` 内联片段）与 `mergeCommit: null`；实时监控 10 分钟软超时与 `x-ratelimit-remaining` 安全水位，安全断点续传。
- **Diff 拉取与三重哈希**：调用 REST `GET /repos/{o}/{r}/pulls/{n}`（`Accept: application/vnd.github.diff`），406 记 `too_large`（回退 `gitCommit` digest），404/410/451 记 `unavailable`，429/5xx 退避/失败中止。
- **无状态确定性上游巡检**：按 `recordId` 升序 50 条/批，以 `Math.floor(Date.now() / 86400000) % totalBatches` 取当日分片；放行 GraphQL `nodes(ids)` 的单槽 `NOT_FOUND`/`FORBIDDEN` 并经 REST 复核区分 `archived` / `private_or_deleted` / `dmca_blocked` / `api_error`；状态无实质变化不改单条 `checkedAt`。
- **原子提交与失败不覆盖**：
  - 临时目录完成全部数据写入、SVG 渲染与结构校验；任一环节或部分 API 失败直接非零退出，**绝不推送残缺数据覆盖旧 SVG**。
  - 独立临时工作树操作 `gitreceipt-data` 孤儿分支（严禁与 `main` 产生共同祖先），固定 Author/Committer 为 `github-actions[bot]`。
  - 无实质变化且距 `lastHeartbeatAt < 30 天` 时静默退出；达到 30 天心跳时刷新 `manifest` 并重渲 SVG。

#### 1.4 Reusable Workflow 与确定性构建（`.github/`）
- 新增 `.github/actions/runner/action.yml`（`runs.using: 'node24'`）及 `esbuild` 确定性打包脚本（固定平台、无时间戳/随机注释，输出 `dist/index.js`）。
- 新增 `.github/workflows/sync.yml`：所有 `inputs.*` 严格经 `env:` 传入 Node 进程并用 Zod 校验（禁止 `run:` 直接插值），配置 `concurrency: { group: gitreceipt-${{ github.repository }}, cancel-in-progress: false }`。
- 新增 `.github/workflows/ci.yml`：自动执行 `corepack pnpm typecheck`、`build`、`test` 与打包产物体积/确定性检查。

#### 1.5 P0 CLI 与 AI Agent 接入（`packages/cli` + `docs/llms-install.md`）
- `gitreceipt init`：自动检测当前 Git 仓库与 `<user>/<user>` 主页仓提示；支持交互式 3 步与 `--yes` 非交互模式、`--dependabot` 可选参数；幂等生成 `.github/workflows/gitreceipt.yml`（含 `push` 监听自身以实现首推即时出图、随机 cron 分钟、`# vX.Y.Z` 注释）及 README `<!-- GITRECEIPT:START/END -->` 双色 `<picture>` 注入；提示缓存延迟与本地备份意识。
- `gitreceipt doctor`：检查 `id-token: write` / `contents: write` 权限、`gitreceipt-data` 分支、`manifest` 45 天新鲜度、工作流 `disabled_inactivity` 状态及恢复命令。
- `docs/llms-install.md`：提供前置检查、禁止行为（不索要 PAT、不改官方工作流地址、不污染 `main`）、确定性命令与推送后自检步骤。

#### 1.6 L1 验收标准（P0 Gate）
- [ ] 在私有沙箱调用仓（以及公开后的干净主页仓）分别以真人与 AI Agent 按 `init` 完成配置，推送后 1 分钟内生成 `gitreceipt-data` 与双色 SVG，零 PAT、零 `main` 分支数据文件。
- [ ] 断网、全量 API 失败、单仓库部分 API 失败三种场景下，原有 `cards/*.svg` 与 `ledger/*` 保持完好不变。
- [ ] 模拟时钟连续运行 50 天无新 PR：30 天心跳按期触发并刷新 SVG 同步日期，不误报 Stale。
- [ ] 自建 Organization 自合入 PR 演练：`selfMerged = true`，启用 `exclude_self_merged` 时 `shownCount`/`collectedCount` 正确且卡片展示过滤标注。
- [ ] 全部单测、类型检查与确定性打包验证通过。

---

### 硬门禁：Naming Freeze & Public Hosting Gate（P1 启动前必过）

- [x] 确认永久 GitHub Org / 仓库名（已定名并占位 `https://github.com/gitreceipt` 及 `gitreceipt/gitreceipt`）
- [ ] 确认永久 npm 包名、Schema URI 域名与数据分支名，解除 `packages/*` 占位标识
- [ ] 工作流宿主仓库公开上线并开启 Tag/Branch Ruleset（禁止强推与删 Tag）、维护者 2FA/硬件密钥与提交签名策略

---

### Stage 2（P1 / L2）：自动存证、签名准入与离线验证

**目标**：在不增加用户手动操作或 PAT 的前提下，每次有效同步自动签发单个 Sigstore Ledger Head、生成可下载离线快照包，并交付离线验真/导出/本地归档/撤回完整闭环。

#### 2.1 共享 Node 验真引擎（`packages/verifier-node`）
- 集成 `@sigstore/verify@4.1.5` + 独立内置的 Sigstore Trusted Root（经 `@sigstore/tuf` 固化快照）与 `algorithm-policy.json`（**绝不**信任待检证据包内部携带的策略或信任根）。
- 完整校验 OIDC 5 项 Fulcio V2 扩展（`.8` Issuer、`.11` `github-hosted`、`.17` `repository_owner_id === contributor.userId`、`.9` Build Signer URI 与 `.10` `job_workflow_sha` 策略匹配 + 采集器自身 OIDC SHA 自信任规则）及可信时间窗（30 分钟内）。
- 重算所有 `records/*.json` 的 `leafDigest`、RFC 6962 `recordsMerkleRoot`、`manifestSha256`、`indexSha256`、`tombstonesSha256`，支持待生效墓碑分区校验与 `--pin-head` 防缩水链式核验（`prevHeadDigest`）。
- 输出符合 §10.11 + §11.7 契约的 `VerificationReport` 与 `SnapshotVerificationReport`（lite 下 `temporalAnchor.status = 'missing'`、警告 `NO_TEMPORAL_ANCHOR`、`overallGrade` 上限 `partial`）。

#### 2.2 P1 采集准入、自动签名与离线证据包（`packages/collector`）
- **P0 → P1 首次签发准入（§12.1）**：当分支无 `ledger/head.json` 时进入迁移准入模式——仅将 P0 既有 `recordId` 作 GraphQL `nodes(ids)` 定位线索，所有记录必须经本次 GitHub API 重新核实作者不可变 ID、公开状态、外部归属与 MERGED 状态并重新生成 Statement 后才可入树；确实 404/私有（非 5xx 临时错误）的旧记录迁入 `ledger/retained-unverified.json`，不计入已存证数；未完成全量核验前不标 `backfillCompleted = true`。
- **后续增量验签继承（§12.1）**：调用 `@gitreceipt/verifier-node` 验证上一版 `head.json`、策略与全量旧叶（含待生效墓碑分区），校验通过后原样继承旧叶，仅对本次 API 新观测记录生成新叶；**校验失败时立即报错中止发布，绝不覆盖重签**。
- **单次 Sigstore Head 签名**：使用 `@sigstore/tuf` 加载 `signing_config.v0.2.json` + `@sigstore/sign` `bundleBuilderFromSigningConfig({ timeout: 20000 })` 为 `ledger/head.json` 执行单次签名（无论本次新增多少条 PR，均仅 1 次签名）。
- **发布前自检与离线包生成**：生成 `ledger/snapshot-bundle.json`、重渲 SVG（`<desc>` 写入新 `headSeq` 与摘要前 8 位），并在 `git push` 前用 `@gitreceipt/verifier-node` 对待提交目录与 `snapshot-bundle.json` 执行完整自检，全部通过后以单次 Git 提交原子发布。

#### 2.3 P1 CLI 全命令集（`packages/cli`）
- `gitreceipt verify <dir|file|username>`：支持目录、离线 `snapshot-bundle.json`、单条 `export` 文件与远端 `<username>`；支持 `--diff <file>` 三重哈希核对、`--pin-head <file>` 防缩水核验与 `--json` 机器输出；明确声明“该记录属于指定的已签快照”。
- `gitreceipt export <recordId> --out <file>`：现算 RFC 6962 `merklePath`，导出自包含单条举证 JSON。
- `gitreceipt archive`：将各记录 `.diff` 下载至本地 `~/.gitreceipt/archive/<userId>/` 并校验三重哈希（哈希偏差仅提示“GitHub 输出可能已变化”，不判定凭证无效）。
- `gitreceipt retract <recordId> --reason=<user_request|privacy|upstream_takedown>`：按 §2.6 规则删除记录文件并写入待生效墓碑，提醒用户彻底抹除历史需重写孤儿分支。
- 更新 `init` 与 `docs/llms-install.md`：内嵌 P1 发布 SHA、生成离线快照包下载链接、在安装输出中明确提示异地留存，并在 `llms-install.md` 文件头声明版本与 SHA-256。

#### 2.4 可复现构建与供应链加固发布流水线（`.github/workflows/release.yml`）
- 实现三步无循环发布：`C_bundle` → `verify-reproducible`（干净 Runner 零偏差字节比对 + SLSA provenance）→ `C_release`（锁 `@C_bundle_sha` 并打签标）→ CLI 注入 `C_release_sha` 与本版策略 + `npm publish --provenance` + `llms-install.md` 哈希校验 → `C_policy` 归档白名单。

#### 2.5 L2 验收标准（P1 Gate）
- [ ] **升级篡改防御（§12.3 #1）**：升级前人为篡改一条 P0 记录，升级后该内容只能被 API 真实数据覆盖或迁入 `retained-unverified.json`，绝不原样入树。
- [ ] **增量篡改拒签（§12.3 #2）**：人为篡改已签 `statement` 或 `leaves.json`，下一次增量同步拒绝发布，上一版卡片与账本保持可用。
- [ ] **撤回闭环**：执行 `retract` 后下次自动同步顺利通过待生效墓碑核验并签发新 Head，且不再重新采集该 `recordId`。
- [ ] **大账号压测**：≥500 PR 首次回溯每次运行仅产生 1 次 Sigstore 签名调用，`leaves.json` 与 `head.json` `recordsMerkleRoot` 一致，触发配额/软超时保护时可无损续传。
- [ ] **断网离线核验（§12.3 #3）**：从干净主页仓安装一次后，零手动签发完成首次出图与自动更新；将下载的 `snapshot-bundle.json` 与 `export` 文件拷贝至断网环境执行 `gitreceipt verify` 均验证通过。
- [ ] **供应链验证**：`verify-reproducible` 通过，`init` 内嵌 SHA 与 release tag 严格一致。

---

### Stage 3（P2 / v0.2 "Full-Proof" — 已解冻实施，D3 除外）

> **设计基线**：遵循 `v0.2 Full-Proof` 锁定设计（D1–D6），详细接口与文件格式以 `docs/design/v0.2-full-proof.md` 为准。私有仓开发期保持 `gitreceipt/gitreceipt` 私有、不提前对外部署。

#### 3.1 OpenTimestamps 比特币时间锚定（D1）
- **承诺对象与链式传递**：对每次新签发的 `ledger/head.json` 计算 `headDigest = lowercase_hex(SHA-256(UTF8(JCS(head.bundle))))`；借助 `prevHeadDigest` 链式传递，最新确认区块同时锚定此前所有历史 Head。
- **采集与升级状态机（`packages/collector`）**：
  - 提交至 ≥ 2 个公共日历节点（`a.pool.opentimestamps.org`、`b.pool.opentimestamps.org`、`a.pool.eternitywall.com`、`ots.btc.catallaxy.com`），合并生成标准 `.ots` 二进制存至 `proofs/head-<headSeq>.ots`（10s 超时，日历失败非致命仅告警，绝不阻塞发布）。
  - 后续运行轮询升级 pending 证明（`GET /timestamp/<hex>`）；获得 `BitcoinBlockHeaderAttestation` 后保留升级 `.ots` 并写入 `proofs/headers/<height>.json`（`{ height, headerHex, blockHash }`）。
  - **`proofs/` 域隔离**：属于无签名、自验证的辅助域（同 `stats-only.json`），新增或升级证明**严禁**触发 `head.json` 重签。
- **验证与时间感知吊销（`packages/protocol`、`packages/verifier-node`、`packages/verifier-web`）**：
  - 纯同构 OTS 二进制解析器（严格深度/体积上限，拒绝尾随垃圾字节）+ 操作重放（`sha256`/`sha1`/`ripemd160`/`append`/`prepend`/`reverse`/`hexlify`）+ 80B 区块头 PoW 核验（`dSHA256(header) <= target(nBits)`）。
  - 在线模式经 ≥ 2 个区块浏览器（`mempool.space`、`blockstream.info`）交叉核对 `blockHash` → `confirmed`；离线仅 PoW 通过 → `confirmed_offline`（附告警）；否则 `pending` / `missing` / `invalid`。
  - 激活 `algorithm-policy` 中 `untrustedFromBitcoinHeight` 时间感知吊销：已吊销 collector 仅当存在确认锚定且 `bitcoinBlockHeight < untrustedFromBitcoinHeight` 时放行并附 `COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER`。

#### 3.2 GitHub `web-flow` 原生提交收据（D2）
- **采集**：对带 `mergeCommitSha` 的 `MERGED` 记录，经 REST `GET /repos/{o}/{r}/git/commits/{sha}` 获取 `verification.signature` / `payload`，写入 `ledger/receipts/<recordId>.json`（无签名、自验证，位于 `leafDigest` 之外，支持历史记录逐步补采与限流让步）；新增 `sync.yml` 白名单输入 `include_origin_receipt`（boolean，默认 `true`）。
- **验证**：在 `payload` 中还原 `gpgsig` 头重建原始 Git commit 对象，校验 `SHA-1("commit <len>\0" + raw) === commitSha === statement.mergeCommitSha`，再用同构 `openpgp`（v6，浏览器安全）针对内置 GitHub `web-flow` 公钥环验签（现役 `RSA-4096` `968479A1AFF927E37D1A566BB5690EEEBB952194`；历史 `RSA-2048` `5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23` 仅对 `2024-01-16` 过期前提交有效）。无签名记 `originReceipt: 'absent'`，绝不使凭证失效。

#### 3.3 明确不做项（D3 — 保持冻结/预留）
- **不引入单条记录独立 Sigstore Bundle**：RFC 6962 Merkle Tree + 单次签名 `Ledger Head` 在密码学上等价，同时避免触发 Sigstore 公共实例限流。
- **后量子策略**：保留异构三重哈希（`sha256`/`sha384`/`sha3_256`）与 `extraSignatures[]` 扩展槽，由比特币纯 SHA-256 区块头时间锚承担现阶段抗量子时间护盾。

#### 3.4 零后端浏览器验真引擎与静态站点（D4 & D5）
- **`packages/verifier-web`（`@gitreceipt/verifier-web`）**：100% 浏览器安全同构包（零 Node 内置模块，`lib: ["ES2023", "DOM"]`, `types: []`），基于 WebCrypto + `@peculiar/x509` + `pkijs`/`asn1js` + `openpgp` + `@noble/*` 在浏览器端完整验证 Sigstore Bundle v0.3（Fulcio 证书链、DSSE PAE ECDSA-P256、Rekor v1 SET/包含证明、Rekor v2 Checkpoint/包含证明、RFC 3161 TSA、Fulcio V2 5 项 OIDC 声明与策略）、账本 Merkle、OTS 与 `web-flow` 收据；必须通过与 `verifier-node` 在真实 `fixtures/conformance/` 语料上的差分一致性测试。
- **`apps/verifier`（`@gitreceipt/verifier-app`）**：零服务端、零外部字体/CDN 的 Vite 静态应用（承接 `DESIGN.md` 档案小票视觉体系），支持 `?u=<login>` 拉取远端 `snapshot-bundle.json`（含 `proofs`/`receipts`）或本地拖放离线验证，Web Worker 逐步展示 5 维报告与明确快照归属声明；部署目标为 GitHub Pages（`VERIFIER_BASE_URL = https://gitreceipt.github.io/gitreceipt/`，`.github/workflows/pages.yml` 仅在仓库公开后激活）。
- **评级升级与向后兼容（D5）**：`overallGrade: 'verified'` 要求签名 + collector + 账本全部通过且时间锚 `confirmed`；`confirmed_offline` 或 `pending` 记为 `partial`；任何完整性失败记为 `invalid`。`snapshot-bundle.json` 升级至支持可选 `proofs` / `receipts` 的 v0.2 格式，同时完全向后兼容 v0.1 快照（验真为 `partial`）。
- **渲染器与 CLI 适配**：4 套 SVG 主题克制增加可选锚定标识（如 `BTC #<height>` / `anchoring`）并保持 WCAG AA `≥ 4.5:1` 与零 Unicode 图标；CLI 增强 `verify`（新增 `--offline`）、`doctor`（OTS 待确认超时与日历可达检查）、`init`（附克制验真页链接）与 `export`（内嵌收据与 `.ots` 证明）。

---

## 六、风险登记册与测试防坑清单

| 风险项 | 触发场景 | 缓解措施与测试覆盖 |
|---|---|---|
| **JCS 与排序漂移** | `-0`、大浮点数、Unicode 代理对、`localeCompare` 差异导致双端哈希不一致 | 使用 RFC 8785 官方测试向量 + ASCII 码元排序单测 |
| **GitHub API 脏数据** | `mergedBy: null`、Bot/Mannequin 合并者、`mergeCommit: null`、GraphQL `nodes(ids)` 部分 `NOT_FOUND`、`.diff` 返回 406 | 构造全量 mock 夹具单测覆盖每类返回体，确保非致命状态不中断流水线、5xx 错误必中断以防写残缺数据 |
| **Actions 配额耗尽** | ≥500 PR 首次回溯打满 1,000 REST/hr 配额 | 读取响应头 `x-ratelimit-remaining`，低于安全阈值（如 50）提前 checkpoint 落盘续传 |
| **孤儿分支 Git 异常** | 远端首次无 `gitreceipt-data` 分支、或意外与 `main` 产生共同祖先 | 在独立临时 worktree 用 `git checkout --orphan` 创建并显式断言 `git merge-base main gitreceipt-data` 失败 |
| **SVG 安全与排版溢出** | 恶意仓库名/PR 标题含 `<script>`、`]]>`、bidi 控制符、超长 CJK/Emoji | 严格实体转义 + 控制符剔除 + 宽度截断 + 单测用 XML 解析器扫描禁止标签与事件属性 |
| **离线验真信任根污染** | 恶意构造的 `snapshot-bundle.json` 企图自带伪造策略或信任根 | 协议层禁止 bundle 包含策略/信任根字段；`verifier-node` 仅从自身安装目录加载受控策略与 TUF 根 |
| **私有仓工作流调试误区** | 私有 `gitreceipt/gitreceipt` 被公开 `MiohalationM/MiohalationM` 引用报 404/权限错误 | P0 阶段严格走同仓或私有沙箱仓测试，公开上线前切至公开仓 |
