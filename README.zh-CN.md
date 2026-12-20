<div align="center">

# GitReceipt

[English](./README.md) · **简体中文**

**让每一次被合并的开源贡献，都有一张小票。**

为你的 GitHub 个人主页 README 自动生成深浅双色静态外部 PR 展示卡片——零 PAT、零 `main` 分支污染、支持浏览器与命令行离线独立验真。

[快速开始](#快速开始) · [四套主题](#四套主题) · [为什么可信](#为什么可信在线与离线验真) · [诚实边界](#诚实边界) · [在线验真页](https://gitreceipt.github.io/gitreceipt/?lang=zh) · [协议规范 v0.2](docs/protocol-v0.2.md)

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

## 为什么可信（在线与离线验真）

每张小票背后都有一份公开的签名快照。点击小票即可在[浏览器验真页](https://gitreceipt.github.io/gitreceipt/?lang=zh)纯本地核验，也可以下载整份快照或单条 PR 证明，用 `npx @gitreceipt/cli@0.2.0 verify <文件> --offline` 脱离 GitHub 离线复验——全程零后端，只信赖验证器自带的内置信任根。

| 验证环节 | 它防什么 | 底层机制 |
|---|---|---|
| **1. 谁生成的** | 防止本人在本地跑脚本伪造假数据 | GitHub Actions OIDC + Fulcio 短期证书（仅认官方工作流与 GitHub 托管环境，强制归属一致） |
| **2. 有没改过** | 防止生成后被人偷偷修改账本 | Sigstore 签名 + Rekor 公开透明日志 |
| **3. 每条 PR 核对** | 防止塞入假 PR 或篡改明细，支持单独分享一条 | RFC 6962 Merkle 树 + 规范化摘要与三重 Diff 哈希 |
| **4. 存在时间** | 防止事后倒填时间或回溯伪造历史 | OpenTimestamps 比特币区块锚定（自动升级，绝不重签） |
| **5. 合并源头佐证** | 交叉印证合并提交确由 GitHub 官方签发 | 可选 GitHub `web-flow` GPG 提交回执 |

<details>
<summary>展开密码学实现细节与单条 PR 离线分享说明</summary>

- **只分享单条 PR：** 在浏览器验真页加载任意已通过校验的真实快照，展开目标 PR 后点击 **下载单条 PR 证明**。导出的 JSON 仅包含该条 PR、已签账本头、RFC 6962 Merkle 路径，以及对应的 `.ots` / 区块头 / `web-flow` 回执（不包含其他 PR 明细或本地补丁）。收件人切换至「本地核对 BTC」拖入验真页，或执行 `npx @gitreceipt/cli@0.2.0 verify <文件> --offline` 即可离线复验。
- **Sigstore 与 Fulcio V2 OIDC：** 校验 Fulcio 证书链、ECDSA-P256 DSSE 签名、Rekor v1/v2 包含证明或 RFC 3161 TSA 时间戳（±30 分钟可信窗），以及 5 项 OIDC 扩展（签发者 `.8`、官方白名单 `sync.yml` 引用 `.9` 与提交 SHA `.10`、`github-hosted` `.11`、`repository_owner_id === contributor.userId` `.17`）。
- **Merkle 账本与防缩水：** 重算 `leafDigest = sha256(JCS(statement))`，比对 `recordsMerkleRoot`、`manifestSha256`、`indexSha256`、`tombstonesSha256`，并支持 `--pin-head` 链式防缩水检查。
- **OpenTimestamps 与比特币 PoW：** 从 `headDigest = sha256(JCS(head.bundle))` 重放 `.ots` 运算至 80 字节比特币区块头，校验难度 PoW（`dSHA256(header) <= target(nBits)`），在线经 ≥ 2 个区块浏览器（`mempool.space`、`blockstream.info`）交叉核对区块哈希达成 `verified`（离线模式记 `partial`）。
- **GitHub `web-flow` GPG：** 将 `gpgsig` 还原回原始 Git commit 对象校验 SHA-1 与 `mergeCommitSha` 一致，并用内置公钥环离线完成 OpenPGP 验签（现役 `RSA-4096`，历史 `RSA-2048` 仅限 `2024-01-16` 前提交）；无回执不影响凭证有效性。
- **浏览器与 Node 双端一致：** `@gitreceipt/verifier-web`（Web Worker 纯 WebCrypto）与 `@gitreceipt/verifier-node` 对相同输入产出完全一致的验证报告。

</details>

---

## 诚实边界

| 这份小票证明 | 这份小票不保证 |
|---|---|
| 展示的 PR 确由官方工作流在 GitHub 托管环境中采集并绑定到不可变 `userId` 签发 | 不评价代码质量、含金量，也不证明账号背后自然人身份唯一 |
| 每条记录都归属于这份未经篡改的已签快照（`snapshot_membership`） | 不宣称“包含该账号的全部历史 PR”（仅证明已收录项属实） |
| 比特币出块确认后，该快照的存在时间严格早于对应区块时间 | 安装前已合并的历史回填 PR 只证明采集时间，不证明原始合并时间（标记 `BACKFILLED_RECORD`） |
| 默认仅采集公开外部已合并 PR（`include_stats_only: false`），可用 `retract` 移出活跃账本 | `retract` 不自动擦除旧 Git 提交（除非重写孤儿分支）；完整离线留存请备份到 GitHub 之外 |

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

## 开源协议

基于 [MIT License](./LICENSE) 协议开源。
