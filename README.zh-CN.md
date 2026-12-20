<div align="center">

# GitReceipt

[English](./README.md) · **简体中文**

**让每一次被合并的开源贡献，都有一张小票。**

为你的 GitHub 个人主页 README 自动生成深浅双色静态外部 PR 展示卡片——零 PAT、零 `main` 分支污染、支持浏览器与命令行离线独立验真。

[快速开始](#快速开始) · [四套主题](#四套主题) · [如何验真](#如何验真) · [在线验真页](https://gitreceipt.org/?lang=zh) · [协议规范 v0.2](docs/protocol-v0.2.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt 贡献小票预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

</div>

GitReceipt 通过定时 GitHub Actions 自动整理你合并到公开外部仓库的 Pull Requests，在独立的 `gitreceipt-data` 分支上生成纯静态深浅双色 SVG 卡片——无需第三方画图服务、无需 Personal Access Token，也不向 `main` 分支写入数据文件。每次快照都带有密码学签名，可在[浏览器](https://gitreceipt.org/?lang=zh)或命令行离线独立核验。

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

请遵守文档中的步骤与安全规则，推送后运行 `npx @gitreceipt/cli@0.2.1 doctor` 确认正常。
```

完整安装步骤、最小权限（`contents: write`、`id-token: write`）与安全规则均写在 [docs/llms-install.md](docs/llms-install.md) 中（`Document-SHA256`：`20d1551602c471f7cbbd3a708bb52cda5203e56f556d79652ded7275741b97f4`）。

</details>

<details>
<summary><strong>手动安装（CLI）</strong> — 需 Node.js &gt;= 22.22.2</summary>

<br />

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.2.1 init --locale=zh-CN
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

推送后会自动触发首次同步，并在独立的 `gitreceipt-data` 分支生成卡片。默认只收集公开外部仓库中已合并的 PR（`include_stats_only: false`）。

| 命令 | 说明 |
|---|---|
| `npx @gitreceipt/cli@0.2.1 init` | 写入 `.github/workflows/gitreceipt.yml` 并向 `README.md` 注入 `<!-- GITRECEIPT:START/END -->` 卡片块（支持 `--yes`、`--theme=receipt\|github\|emission\|rail`、`--locale=zh-CN`、`--include-stats-only`、`--no-origin-receipt`、`--dependabot`）。 |
| `npx @gitreceipt/cli@0.2.1 doctor` | 检查工作流权限、官方采集器 SHA 锁定、`gitreceipt-data` 分支、新鲜度与 OTS 状态（支持 `--offline`）。 |
| `npx @gitreceipt/cli@0.2.1 verify <target>` | 核验 GitHub `<login>`、本地目录、`snapshot-bundle.json` 或单条导出证明（支持 `--offline`、`--diff <file>`、`--pin-head <file>`、`--json`）。 |
| `npx @gitreceipt/cli@0.2.1 export <recordId> --out proof.json` | 导出自包含的单条 PR 离线证明 JSON。 |
| `npx @gitreceipt/cli@0.2.1 archive` | 将 PR `.diff` 下载到本地 GitHub 之外目录（`~/.gitreceipt/archive/<userId>/`）并校验哈希。 |
| `npx @gitreceipt/cli@0.2.1 retract <recordId> --reason=privacy` | 从活跃账本移除指定记录并写入墓碑（需在 `gitreceipt-data` 工作目录或通过 `--dir <路径>` 执行；历史提交不会被自动擦除）。 |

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
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@e4c5ea5cb8e30fe764542086ea74db5dd73ce6ce # v0.2.1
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
  <a href="https://gitreceipt.org/?u=<login>&amp;lang=zh">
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

<details>
<summary><strong>升级已有配置</strong> — Dependabot 自动提 PR、CLI 或手动改 SHA</summary>

<br />

只要旧版本仍在官方信任策略中保持 `active`，不升级也不会影响现有卡片和验真。发布新版本后，在 `<login>/<login>` 主页仓库里任选一种方式升级即可：

- **Dependabot 自动升级（推荐）：** 安装时带上 `--dependabot`（或在 `.github/dependabot.yml` 中开启 `github-actions` 更新）。工作流中锁定 SHA 末尾保留了 `# v0.2.1` 版本注释，新版本发布后 Dependabot 会自动提升级 PR，点合并即可。
- **通过 CLI 幂等升级：** 在 `<login>/<login>` 仓库里重新执行新版 CLI（自定义过参数时加上 `--overwrite-workflow` 及原有选项；会保留原先的随机定时分钟数，不影响 `gitreceipt-data` 历史账本）：

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.2.1 init --locale=zh-CN --overwrite-workflow
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: upgrade GitReceipt to v0.2.1"
git push
```

- **网页手动升级：** 打开[最新 GitHub Release](https://github.com/gitreceipt/gitreceipt/releases/latest)，把 `.github/workflows/gitreceipt.yml` 里的 `uses:` 行替换为新版本的 40 位 SHA 与 `# vX.Y.Z` 注释并提交即可。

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

## 如何验真

每张小票背后都有一份公开签名快照。点击小票即可在[浏览器验真页](https://gitreceipt.org/?lang=zh)纯本地核验，或下载快照与单条 PR 证明，通过 `npx @gitreceipt/cli@0.2.1 verify <文件> --offline` 脱离 GitHub 离线复验。

- **防本地造假** — 仅接受官方工作流在 GitHub 托管环境中签发的快照（`Actions OIDC` · `Fulcio`）
- **防事后篡改** — 每次同步签名并写入公开透明日志，改动任意字符即验签失败（`Sigstore` · `Rekor`）
- **支持单条拆验** — 每条 PR 编入 Merkle 树，可只导出单条贡献给他人离线复核（`RFC 6962`）
- **防倒填时间** — 摘要锚定至比特币区块，证明快照在对应出块时间前已存在（`OpenTimestamps`）
- **合并源头佐证** — 网页端合并的 PR 附带 GitHub 官方 GPG 提交签名校验（`web-flow GPG`）

<details>
<summary>展开技术细节与单条 PR 离线分享说明</summary>

- **单条 PR 离线分享：** 在浏览器验真页加载任意真实快照，展开目标 PR 后点击 **下载单条 PR 证明**。导出文件仅含该条 PR、已签账本头、RFC 6962 Merkle 路径及对应 `.ots` / 区块头 / `web-flow` 回执，不含其他 PR 或本地补丁。收件人切换至「本地核对 BTC」拖入验真页，或运行 `npx @gitreceipt/cli@0.2.1 verify <文件> --offline` 即可复验。
- **Sigstore 与 Fulcio V2 OIDC：** 校验 Fulcio 证书链、ECDSA-P256 DSSE 签名、Rekor v1/v2 包含证明或 RFC 3161 TSA 时间戳（±30 分钟可信窗），以及 5 项 OIDC 扩展（签发者 `.8`、官方白名单 `sync.yml` 引用 `.9` 与提交 SHA `.10`、`github-hosted` `.11`、`repository_owner_id === contributor.userId` `.17`）。
- **Merkle 账本与防缩水：** 重算 `leafDigest = sha256(JCS(statement))`，核对 `recordsMerkleRoot`、`manifestSha256`、`indexSha256`、`tombstonesSha256`，并支持 `--pin-head` 链式防缩水检查。
- **OpenTimestamps 与比特币 PoW：** 从 `headDigest = sha256(JCS(head.bundle))` 重放 `.ots` 运算至 80 字节比特币区块头，校验难度 PoW（`dSHA256(header) <= target(nBits)`），在线经 ≥ 2 个区块浏览器（`mempool.space`、`blockstream.info`）交叉核对达成 `verified`（离线模式记 `partial`），升级证明绝不重签 `head.json`。
- **GitHub `web-flow` GPG：** 将 `gpgsig` 还原回原始 Git commit 对象校验 SHA-1 与 `mergeCommitSha` 一致，并用内置公钥环离线验签（现役 `RSA-4096`，历史 `RSA-2048` 仅限 `2024-01-16` 前提交）；无回执不影响凭证有效性。
- **浏览器与 Node 双端一致：** `@gitreceipt/verifier-web`（Web Worker 纯 WebCrypto）与 `@gitreceipt/verifier-node` 对相同输入输出完全一致的报告。

</details>

### 证明边界

- **只证已收录项属实** — 证明展示的 PR 属于这份未经篡改的已签快照，不评价代码质量，也不宣称包含该账号的全部历史 PR。
- **默认只收公开外部已合并 PR** — 未合并统计默认关闭（`include_stats_only: false`）；安装前的历史回填 PR 只证明采集时间，不证明原始合并时间（标记 `BACKFILLED_RECORD`）。
- **撤回与备份边界** — `retract` 会移出活跃账本并阻止再次采集，但不会擦除旧 Git 提交；如需脱离账号长期留存，请将快照或本地归档备份到 GitHub 之外。

完整威胁模型与规范条款见 [docs/protocol-v0.1.md §3](docs/protocol-v0.1.md#3-trust-assumptions--non-goals) · [docs/protocol-v0.2.md](docs/protocol-v0.2.md)。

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

## 安全与贡献

- **安全漏洞上报**：如发现验真绕过、工作流注入或 XSS 等安全问题，请按 [SECURITY.md](./SECURITY.md) 通过私密通道上报，勿直接提交公开 Issue。
- **参与贡献**：本地开发与项目边界说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **社区交流**：早期开源分享与交流来自 [LINUX DO](https://linux.do) 社区。

## 开源协议

基于 [MIT License](./LICENSE) 协议开源。

*GitReceipt 为独立开源项目，与 GitHub, Inc. 及 Git 项目无官方隶属或赞助关系。*
