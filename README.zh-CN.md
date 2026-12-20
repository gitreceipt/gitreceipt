<div align="center">

# GitReceipt

[English](./README.md) · **简体中文**

**让每一次被合并的开源贡献，都有一张小票。**

为你的 GitHub 个人主页 README 自动生成深浅双色静态外部 PR 展示卡片——零 PAT、零 `main` 分支污染、支持浏览器与命令行离线独立验真。

[快速开始](#快速开始) · [手动 YAML](#无-nodejs-纯网页手动配置) · [AI 安装](#方案-b--ai-安装claude-code--cursor--codex--antigravity) · [四套主题](#四套原生-svg-主题) · [浏览器验真页](#零后端浏览器验真页与五层证据链) · [协议规范 v0.2](docs/protocol-v0.2.md) · [信任假设与非目标](#信任假设与非目标)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt 档案热敏小票卡片预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

</div>

> **当前状态（`v0.2.0`）：** 官方仓库 [`gitreceipt/gitreceipt`](https://github.com/gitreceipt/gitreceipt) 与零后端浏览器验真页（[`https://gitreceipt.github.io/gitreceipt/?lang=zh`](https://gitreceipt.github.io/gitreceipt/?lang=zh)）已正式公开上线。你可以直接通过下方「无 Node.js 纯网页手动配置」立即接入，npm CLI 正式发包后也可使用 `npx gitreceipt` 一键配置。

GitReceipt 通过定时 GitHub Actions 自动整理你合并到公开外部仓库的 Pull Requests，在完全隔离的孤儿分支 `gitreceipt-data` 上生成纯静态深浅双色 SVG 卡片——无需第三方在线画图服务（不会 502）、无需 Personal Access Token，也不会向 `main` 分支写入任何数据文件或污染绿格子。每次快照都带有密码学签名，可在浏览器或命令行中独立离线复验。

---

## 快速开始

无论通过命令行还是交由 AI 编程助手配置，最终产物完全一致：`.github/workflows/gitreceipt.yml` 与 `README.md` 卡片片段，仅依赖仓库内置的 `GITHUB_TOKEN` 与 GitHub Actions OIDC（`id-token: write`）。

### 方案 A — 手动安装（CLI）

需要 **Node.js >= 22.22.2**：

```bash
cd <login>/<login>
npx gitreceipt@0.2.0 init --locale=zh-CN
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

将 `.github/workflows/gitreceipt.yml` 推送至默认分支后，工作流会通过 `push.paths` 立即触发首次同步并生成卡片，无需手动运行，也无需配置 PAT 或任何 Secrets。默认仅采集公开外部仓库中已合并（`MERGED`）的 PR（`include_stats_only: false`，未合并 PR / 合并率统计默认关闭，按需显式开启）。

| 命令 | 说明 |
|---|---|
| `npx gitreceipt@0.2.0 init` | 幂等生成 `.github/workflows/gitreceipt.yml` 并向 `README.md` 注入 `<!-- GITRECEIPT:START/END -->` 卡片块（支持 `--yes`、`--theme=receipt\|github\|emission\|rail`、`--include-stats-only`、`--no-origin-receipt`、`--dependabot`）。 |
| `npx gitreceipt@0.2.0 doctor` | 检查工作流最小权限、官方采集器 SHA 固定版本、`gitreceipt-data` 分支、45 天新鲜度、60 天定时停摆、OTS 待确认超期（>24h）、公共日历连通性与 `include_origin_receipt` 状态。 |
| `npx gitreceipt@0.2.0 verify <target>` | 使用独立内置信任根核验本地目录、已下载的 `snapshot-bundle.json`、单条导出证明或远端 GitHub `<login>`（支持 `--offline`、`--diff <file>`、`--pin-head <file>`、`--json`）。 |
| `npx gitreceipt@0.2.0 export <recordId> --out proof.json` | 导出自包含单条 `v0.2` 离线证明 JSON（内嵌现算的 RFC 6962 `merklePath`、Head `.ots` 证明与 `web-flow` 提交收据）。 |
| `npx gitreceipt@0.2.0 archive` | 将 PR `.diff` 下载至本地 GitHub 之外目录（`~/.gitreceipt/archive/<userId>/`）并校验异构三重哈希，全程不上传任何内容。 |
| `npx gitreceipt@0.2.0 retract <recordId> --reason=privacy` | 从当前活跃账本移除指定记录并写入待生效墓碑（`ledger/tombstones/<id>.json`）以防止后续重新采集（不会自动擦除历史 Git 提交，除非重写孤儿分支）。 |

- **安装与更新**　展示未签名的合并统计时，同时传入 `--include-stats-only --show-stats`。如需替换自定义工作流，先核对原配置，再用 `--overwrite-workflow` 并带齐希望保留的选项。CLI 生成的卡片在视口宽度不超过 540px 时自动切换为紧凑小票，宽版主题也适用。
- **验真**　按用户名查询时，会向 GitHub 核对当前账号 ID 与快照是否一致。CLI 显式指定 `owner/repo` 可读取镜像。离线验真请下载文件后运行 `verify --offline`。`doctor --offline` 只检查本地文件与 Git 引用。
- **归档与撤回**　归档时，内容变化或无法核对的补丁会另存，保留原有已验证副本。在单独检出的 `gitreceipt-data` 工作目录中运行 `retract`，或用 `--dir <工作目录>` 指定路径。检查更改后，提交并推送到该分支，下一次同步会签署更新后的账本。历史提交和已下载副本仍然保留。

#### 无 Node.js 纯网页手动配置

<details>
<summary>无需本地 CLI，直接在 GitHub 网页端复制配置</summary>

1. 在你的 `<login>/<login>` 个人主页仓库中新建 `.github/workflows/gitreceipt.yml`（已锁定到官方 [`v0.2.0`](https://github.com/gitreceipt/gitreceipt/releases/tag/v0.2.0) 发布提交 SHA）：

```yaml
name: GitReceipt Sync

on:
  push:
    paths:
      - ".github/workflows/gitreceipt.yml"
  schedule:
    - cron: "17 3 * * *"
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  sync:
    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@7f456232b9bace415d5e3aba940365a9001f3d30 # v0.2.0
    with:
      theme: receipt
      locale: zh-CN
      include_stats_only: false
      include_origin_receipt: true
```

2. 在 `<login>/<login>` 的 `README.md` 中添加以下卡片代码块（将 `<login>` 替换为你的 GitHub 用户名）：

```html
<!-- GITRECEIPT:START -->
<p align="center">
  <a href="https://gitreceipt.github.io/gitreceipt/?u=<login>&amp;lang=zh">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-light.svg" />
      <img alt="GitReceipt 贡献小票 — <login>" src="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-light.svg" />
    </picture>
  </a>
</p>
<!-- GITRECEIPT:END -->
```

3. 将两个文件提交到默认分支，工作流会自动运行首次同步并创建隔离的 `gitreceipt-data` 孤儿分支。

</details>

### 方案 B — AI 安装（Claude Code / Cursor / Codex / Antigravity）

在你的 `<login>/<login>` 个人主页仓库目录中，将以下提示词直接发送给 AI 编程助手：

```text
请严格按照 https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md
（v0.2.0，Document-SHA256: 85e6b123cabe1fa3d962aac4b3bd0f3bdf81d7326b703d398123db72f16fd17a）
为当前 GitHub 个人主页仓库配置 GitReceipt，使用 --locale=zh-CN 生成简体中文卡片。编辑前先核对文档 SHA-256，严禁向我索要 PAT
或添加 Secrets，严禁在 main 分支创建数据文件，保留 40 位 SHA 固定的官方工作流引用，推送后
运行 `npx gitreceipt@0.2.0 doctor` 完成自检。
```

**内置 Agent 安全护栏（[docs/llms-install.md](docs/llms-install.md)）：**
- **零 PAT / 零 Secrets：** 仅申请 `contents: write` 与 `id-token: write`（严禁 `actions: write` 或 `write-all`）。
- **主分支零污染：** 绝不在 `main` / `master` 上创建 `cards/`、`ledger/`、`proofs/` 或任何 `*.svg`。
- **固定 SHA 官方工作流：** 严格锁定 `gitreceipt/gitreceipt/.github/workflows/sync.yml@<40-char-sha> # v0.2.0`（禁止 `@main`）。
- **幂等非交互执行：** 使用 `npx gitreceipt@0.2.0 init --yes --locale=zh-CN`，并校验文档正文规范哈希 `Document-SHA256`（`85e6b123cabe1fa3d962aac4b3bd0f3bdf81d7326b703d398123db72f16fd17a`）。
- **推送后闭环验证：** 提交前审计 `git status`，推送后确认 `gitreceipt-data` 分支生成并执行 `npx gitreceipt@0.2.0 doctor`。

---

## 四套原生 SVG 主题

四套主题和窄屏小票都支持简体中文、英文及深浅两种配色。新安装时可用 `init --theme=rail --locale=zh-CN` 选择中文卡片。已安装的用户可在工作流的 `jobs.sync.with` 下添加 `locale: zh-CN`，下一次同步就会更新卡片。省略该项或设为 `en` 时使用英文。更换语言会保留原有图片地址、仓库名和签名数据。

每套主题均成对输出深浅双色静态 SVG，直接针对 GitHub `#ffffff` 与 `#0d1117` 主页画布调校并满足 WCAG 2.1 AA（`>= 4.5:1`）文本对比度——纯系统字体、手绘矢量星标 `<path>`、零外部字体、零嵌套仪表盘 KPI 方块。在 `.github/workflows/gitreceipt.yml` 中切换主题：

```yaml
jobs:
  sync:
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@7f456232b9bace415d5e3aba940365a9001f3d30 # v0.2.0
    with:
      theme: receipt # receipt（默认）| github | emission | rail
      locale: zh-CN
```

### `receipt` *（默认旗舰 — `348px` 档案热敏小票）*
适合希望主页一眼难忘、易于传播的开发者：锯齿热敏纸轮廓、明细 PR 账单、朱红/珊瑚色 Sigstore + `BTC #height` 存证印章，以及由已签账本头摘要生成的视觉条码。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt receipt 主题预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

### `github` *（Primer 原生 — `780px` 列表卡片）*
适合追求与 GitHub 页面浑然一体的开发者：`6px` 圆角、`44px` 浅底顶栏、原生 Merge Octicon、胶囊计数与 Linguist 语言圆点。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/github-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/github-light.zh-CN.svg" />
  <img alt="GitReceipt github 主题预览" src="docs/assets/previews/github-light.zh-CN.svg" />
</picture>

### `emission` *（实验光谱 — `780px` 标定仪器面板）*
适合工程与系统开发主页：`12px` 刻度对齐的光谱基线，每条谱线同时编码语言色相、PR 权重比例与上游仓库可达性（归档虚线、不可访问衰减短线）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/emission-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/emission-light.zh-CN.svg" />
  <img alt="GitReceipt emission 主题预览" src="docs/assets/previews/emission-light.zh-CN.svg" />
</picture>

### `rail` *（无框分栏账本 — `780px` 瑞士网格）*
适合极简克制的主页排版：去除左右外框，仅以对称的 `1.5px` 上下基准线、左侧 `44px` 粗体数字栏与校准权重刻度线组织信息。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/rail-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/rail-light.zh-CN.svg" />
  <img alt="GitReceipt rail 主题预览" src="docs/assets/previews/rail-light.zh-CN.svg" />
</picture>

---

## 零后端浏览器验真页与五层证据链

如果只想**分享一条 PR**，加载真实快照后，展开目标 PR，点击 **下载单条 PR 证明**。浏览器会在本地生成 JSON，包含该条记录、已签账本头、Merkle 路径，以及已有的对应时间戳证明、区块头和 GitHub 回执。其他 PR 明细和本地补丁不会写入文件。收件人可以切换至“本地核对 BTC”，把文件拖回验真页复验，或在已安装 CLI 的环境中运行 `gitreceipt verify <文件名> --offline`。

签名、采集器策略和账本校验通过，且没有无效证据时，页面才会提供下载按钮。因比特币锚定待确认、缺失或仅完成离线校验而显示 **部分验证** 时，仍可导出快照成员证明。页面上的 **导出 JSON 报告** 仅保存校验结果。

无论使用 `npx gitreceipt@0.2.0 verify` 离线命令行，还是访问零后端静态验真页 `apps/verifier`（公开后部署于 `https://gitreceipt.github.io/gitreceipt/?lang=zh`，支持 `?u=<login>` 一键拉取与本地拖放离线 `snapshot-bundle.json` / 单条导出文件），验证全程均在本地完成，严格采用验证器自带的独立 Sigstore Trusted Root、采集器策略表与 `web-flow` 公钥环：

1. **Sigstore Bundle v0.3 与 Fulcio V2 五项 OIDC 声明：** 校验 Fulcio 证书链、ECDSA-P256 DSSE 签名、Rekor v1/v2 透明日志包含证明与/或 RFC 3161 TSA 时间戳，以及 5 项 Fulcio V2 OIDC 扩展（GitHub Actions 签发者 `.8`、官方白名单 `sync.yml` 引用 `.9` 与提交 SHA `.10`、`github-hosted` 运行环境 `.11`、`repository_owner_id === contributor.userId` `.17`，以及 ±30 分钟可信时间窗）。
2. **RFC 6962 §2.1 Merkle 树与链式 Ledger Head：** 从每条 PR Statement 实时重算 `leafDigest = sha256(JCS(statement))`（单条导出校验 RFC 6962 `merklePath`），比对已签 Head 中的 `recordsMerkleRoot`、`manifestSha256`、`indexSha256`、`tombstonesSha256`，并支持 `--pin-head` 链式防缩水检查。
3. **OpenTimestamps 比特币时间锚定（`proofs/head-<seq>.ots` + `proofs/headers/<height>.json`）：** 从 `headDigest = sha256(JCS(head.bundle))` 重放 `.ots` 运算至 80 字节比特币区块头 Merkle Root，校验证明难度 PoW（`dSHA256(header) <= target(nBits)`），在线经 ≥ 2 个区块浏览器（`mempool.space`、`blockstream.info`）交叉核对 `blockHash` 达成 `confirmed`（评级 `verified`），离线 `--offline` 仅 PoW 通过记 `confirmed_offline`（评级 `partial`）。证明升级绝不重签 `head.json`（`signatureCalls === 0`）。
4. **GitHub `web-flow` GPG 原生提交收据（`ledger/receipts/<recordId>.json`）：** 存在收据时，将 `gpgsig` 还原回原始 Git commit 对象校验 SHA-1 与 `statement.mergeCommitSha` 一致，并用内置 `web-flow` 公钥环离线完成 OpenPGP 验签（现役 `RSA-4096`，历史 `RSA-2048` 仅限 `2024-01-16` 过期前提交）。本地命令行合入无收据记 `absent`，不影响凭证有效性。
5. **浏览器与 Node 双端差分一致性：** `@gitreceipt/verifier-web`（纯 WebCrypto，Web Worker 内运行，零 Node 依赖）与 `@gitreceipt/verifier-node` 对相同输入输出完全一致的验证报告。

---

## 信任假设与非目标

- **GitReceipt 证明什么：** 在 `capturedAt`（与 Sigstore `trustedTime` 偏差 ≤ 30 分钟），白名单内的官方采集器运行在 `github-hosted` Runner 中，从 `https://api.github.com` 观测到了绑定于不可变 `userId === repository_owner_id` 的 PR 事实，并通过 Sigstore 签发了 `ledger/head.json`（获得比特币锚定后，同时证明该快照存在于对应区块时间之前）。
- **GitReceipt 不证明什么：** 不证明 GitHub API 返回事实本身的绝对真实性；不评估代码质量或贡献含金量；不证明账号背后自然人身份唯一；不证明历史回溯 PR 的原始合并时间（回溯记录标记 `BACKFILLED_RECORD`）；也不保证跨时间的账本完整性或持续更新。
- **默认采集范围与撤回边界：** 默认严格仅采集公开外部仓库中已合并（`MERGED`）的 Pull Requests（`include_stats_only: false`，未合并 PR / 合并率统计默认关闭，需显式开启）。执行 `gitreceipt retract` 会将该记录从当前活跃账本移除并写入墓碑以防止后续重新采集，但**不会**自动擦除孤儿分支 `gitreceipt-data` 的历史 Git 提交，除非手动重写该分支历史。
- **离线核验声明边界：** 离线验证严格仅声明 **“本记录属于指定的已签快照”**，不宣称其为最新版或覆盖全部历史贡献。由于 `gitreceipt-data` 默认存于你自己的 GitHub 仓库（与账号属同一故障域），请定期将 `ledger/snapshot-bundle.json` 与 `gitreceipt archive` 留存至 GitHub 之外。

完整威胁模型与规范条款见 [docs/protocol-v0.1.md §3](docs/protocol-v0.1.md#3-trust-assumptions--non-goals) 与 [docs/protocol-v0.2.md](docs/protocol-v0.2.md)。

---

## 工作区结构

```text
packages/
├── protocol/      # 同构协议核（零 Node 依赖：JCS、Merkle、OTS、比特币 PoW、Git commit、Zod Schema）
├── renderer/      # 纯函数深浅双色静态 SVG 渲染器（receipt、github、emission、rail）
├── verifier-node/ # Node 共享验真引擎（Sigstore + OTS + web-flow + 账本，供 collector 与 CLI 复用）
├── verifier-web/  # 浏览器端纯 WebCrypto 验真引擎（与 verifier-node 保持差分一致）
├── collector/     # GitHub PR 采集器、Sigstore 签发、OTS/收据管理、孤儿分支原子发布
└── cli/           # 单包独立发布的开发者 CLI（`gitreceipt`）
apps/
└── verifier/      # 零后端静态 Vite 首页与浏览器验真应用（GitHub Pages 部署目标）
```

## 文档索引

- 开放协议规范（`v0.2 Full-Proof`）：[docs/protocol-v0.2.md](docs/protocol-v0.2.md)
- 开放协议规范（`v0.1-lite` 核心）：[docs/protocol-v0.1.md](docs/protocol-v0.1.md)
- v0.2 API 与架构设计：[docs/design/v0.2-full-proof.md](docs/design/v0.2-full-proof.md)
- 视觉设计系统规范：[DESIGN.md](DESIGN.md)
- 实施计划与锁定决策：[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- AI Agent 自动安装协议：[docs/llms-install.md](docs/llms-install.md)
- 原始 RFC 归档：[docs/RFC-v0.1.md](docs/RFC-v0.1.md)

## 本地开发

需要 **Node.js >= 22.22.2**（对齐 `@sigstore/*` 与 GitHub Actions `node24` 运行时）及 **Corepack**（`pnpm@12.30.1`）。

```bash
corepack pnpm install
corepack pnpm typecheck
corepack pnpm build
corepack pnpm build:action
corepack pnpm test
corepack pnpm test:scripts
corepack pnpm dev:verifier
corepack pnpm clean
```

## 开源协议

基于 [MIT License](./LICENSE) 协议开源。
