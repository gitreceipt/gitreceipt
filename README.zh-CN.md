<div align="center">

# GitReceipt

[English](./README.md) · **简体中文**

**让每一次被合并的开源贡献，都有一张小票。**

为你的 GitHub 个人主页 README 自动生成深浅双色静态外部 PR 展示卡片——零 PAT、零 `main` 分支污染、支持浏览器与命令行离线独立验真。

[快速开始](#快速开始) · [四套主题](#四套主题) · [在线验真页](https://gitreceipt.github.io/gitreceipt/?lang=zh) · [协议规范 v0.2](docs/protocol-v0.2.md) · [信任假设与非目标](#信任假设与非目标)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt 贡献小票预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

</div>

GitReceipt 通过定时 GitHub Actions 自动整理你合并到公开外部仓库的 Pull Requests，在独立的 `gitreceipt-data` 分支上生成纯静态深浅双色 SVG 卡片——无需第三方画图服务、无需 Personal Access Token，也不向 `main` 分支写入数据文件。每次快照都带有密码学签名，可在[浏览器](https://gitreceipt.github.io/gitreceipt/?lang=zh)或命令行离线独立核验。

---

## 快速开始

无需配置 Token，不向 `main` 写入数据文件。按你的习惯展开一种方式即可：

<details>
<summary><strong>AI 安装</strong> — Claude Code / Cursor / Codex / Antigravity</summary>

<br />

在 `<login>/<login>` 主页仓库目录中，把下面这段提示词发给 AI 编程助手：

```text
请按官方安装文档为当前 GitHub 主页仓库配置 GitReceipt（使用 --locale=zh-CN）：
https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md

请遵守文档中的步骤与安全规则，推送后运行 `npx @gitreceipt/cli@0.2.0 doctor` 确认正常。
```

完整安装步骤、最小权限（`contents: write`、`id-token: write`）与安全规则均写在 [docs/llms-install.md](docs/llms-install.md) 中（`Document-SHA256`：`c1085192661fbb5e01cb6144dcbfac918eef07de865ba6e2b793ed2172040717`）。

</details>

<details>
<summary><strong>手动安装（CLI）</strong> — 需 Node.js &gt;= 22.22.2</summary>

<br />

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.2.0 init --locale=zh-CN
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

推送后会自动触发首次同步，并在独立的 `gitreceipt-data` 分支生成卡片。默认只收集公开外部仓库中已合并的 PR（`include_stats_only: false`）。

| 命令 | 说明 |
|---|---|
| `npx @gitreceipt/cli@0.2.0 init` | 写入 `.github/workflows/gitreceipt.yml` 并向 `README.md` 注入 `<!-- GITRECEIPT:START/END -->` 卡片块（支持 `--yes`、`--theme=receipt\|github\|emission\|rail`、`--locale=zh-CN`、`--include-stats-only`、`--no-origin-receipt`、`--dependabot`）。 |
| `npx @gitreceipt/cli@0.2.0 doctor` | 检查工作流权限、官方采集器 SHA 锁定、`gitreceipt-data` 分支、新鲜度与 OTS 状态（支持 `--offline`）。 |
| `npx @gitreceipt/cli@0.2.0 verify <target>` | 核验 GitHub `<login>`、本地目录、`snapshot-bundle.json` 或单条导出证明（支持 `--offline`、`--diff <file>`、`--pin-head <file>`、`--json`）。 |
| `npx @gitreceipt/cli@0.2.0 export <recordId> --out proof.json` | 导出自包含的单条 PR 离线证明 JSON。 |
| `npx @gitreceipt/cli@0.2.0 archive` | 将 PR `.diff` 下载到本地 GitHub 之外目录（`~/.gitreceipt/archive/<userId>/`）并校验哈希。 |
| `npx @gitreceipt/cli@0.2.0 retract <recordId> --reason=privacy` | 从活跃账本移除指定记录并写入墓碑（需在 `gitreceipt-data` 工作目录或通过 `--dir <路径>` 执行；历史提交不会被自动擦除）。 |

</details>

<details>
<summary><strong>纯网页手动配置（YAML）</strong> — 无需 Node.js</summary>

<br />

1. 在 `<login>/<login>` 个人主页仓库中新建 `.github/workflows/gitreceipt.yml`：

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

3. 将两个文件提交到默认分支，工作流会自动运行首次同步并创建 `gitreceipt-data` 分支。

</details>

---

## 四套主题

四套主题均成对输出深浅双色静态 SVG，支持简体中文（`zh-CN`）与英文（`en`）。在 `.github/workflows/gitreceipt.yml` 中配置 `theme` 与 `locale`（或安装时传 `--theme=<名称> --locale=zh-CN`）。[查看英文预览](./README.md#themes)。

### `receipt` *（默认）*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt receipt 主题预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

### `github`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/github-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/github-light.zh-CN.svg" />
  <img alt="GitReceipt github 主题预览" src="docs/assets/previews/github-light.zh-CN.svg" />
</picture>

### `emission`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/emission-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/emission-light.zh-CN.svg" />
  <img alt="GitReceipt emission 主题预览" src="docs/assets/previews/emission-light.zh-CN.svg" />
</picture>

### `rail`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/rail-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/rail-light.zh-CN.svg" />
  <img alt="GitReceipt rail 主题预览" src="docs/assets/previews/rail-light.zh-CN.svg" />
</picture>

---

## 零后端浏览器验真页与五层证据链

如果只想**分享一条 PR**，加载真实快照后，展开目标 PR，点击 **下载单条 PR 证明**。浏览器会在本地生成 JSON，包含该条记录、已签账本头、Merkle 路径，以及已有的对应时间戳证明、区块头和 GitHub 回执。其他 PR 明细和本地补丁不会写入文件。收件人可以切换至“本地核对 BTC”，把文件拖回验真页复验，或在已安装 CLI 的环境中运行 `gitreceipt verify <文件名> --offline`。

签名、采集器策略和账本校验通过，且没有无效证据时，页面才会提供下载按钮。因比特币锚定待确认、缺失或仅完成离线校验而显示 **部分验证** 时，仍可导出快照成员证明。页面上的 **导出 JSON 报告** 仅保存校验结果。

无论使用 `npx @gitreceipt/cli@0.2.0 verify` 离线命令行，还是访问零后端静态验真页（[`https://gitreceipt.github.io/gitreceipt/?lang=zh`](https://gitreceipt.github.io/gitreceipt/?lang=zh)，支持 `?u=<login>` 一键拉取与本地拖放离线 `snapshot-bundle.json` / 单条导出文件），验证全程均在本地完成，严格采用验证器自带的独立 Sigstore Trusted Root、采集器策略表与 `web-flow` 公钥环：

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
└── cli/           # 单包独立发布的开发者 CLI（`@gitreceipt/cli`）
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
