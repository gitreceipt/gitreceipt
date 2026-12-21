<div align="center">

# GitReceipt

[English](./README.md) · **简体中文**

**让每一次被合并的开源贡献，都有一张小票。**

为你的 GitHub 个人主页自动生成深浅双色静态外部 PR 卡片——无需 Token、不污染 `main` 分支、支持浏览器与命令行离线验证。

[2026 年度小票](https://gitreceipt.org/?wrapped=2026&lang=zh) · [快速开始](#快速开始) · [六套主题](#六套主题) · [为什么可信](#为什么可信) · [在线验证页](https://gitreceipt.org/?lang=zh) · [协议文档](docs/protocol-v0.2.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.zh-CN.svg" />
  <img alt="GitReceipt 贡献小票预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

</div>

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

安装前先帮我从文档里的 6 套主题模板与配色、代表作选项中挑一个（或默认用 `--theme=receipt`），遵守文档中的安全规则，推送后运行 `npx @gitreceipt/cli@0.3.0 doctor` 确认正常。
```

完整安装步骤、6 套主题模板、最小权限（`contents: write`、`id-token: write`）与安全规则均写在 [docs/llms-install.md](docs/llms-install.md) 中（`Document-SHA256`：`03d39e537ad5702caef0d52564e51578dea976509525d907fa1dc3ec1011ec6b`）。

</details>

<details>
<summary><strong>手动安装（CLI）</strong> — 需 Node.js &gt;= 22.22.2</summary>

<br />

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.3.0 init --locale=zh-CN
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

推送后会自动触发首次同步，并在独立的 `gitreceipt-data` 分支生成卡片。默认只收集公开外部仓库中已合并的 PR（`include_stats_only: false`）。

| 命令 | 说明 |
|---|---|
| `npx @gitreceipt/cli@0.3.0 init` | 写入 `.github/workflows/gitreceipt.yml` 并向 `README.md` 注入 `<!-- GITRECEIPT:START/END -->` 卡片块（支持 `--yes`、`--theme=receipt\|portfolio\|stamp\|github\|emission\|rail`、`--locale=zh-CN`、`--accent=<色值>`、`--featured=0-5`、`--pin-prs=<PR列表>`、`--with-featured-links`、`--year=YYYY`、`--org=<组织>`、`--lang=<语言>`、`--title="..."`、`--include-stats-only`、`--no-origin-receipt`、`--dependabot`）。 |
| `npx @gitreceipt/cli@0.3.0 doctor` | 检查工作流权限、官方采集器 SHA 锁定、`gitreceipt-data` 分支、新鲜度与 OTS 状态（支持 `--offline`）。 |
| `npx @gitreceipt/cli@0.3.0 verify <target>` | 核验 GitHub `<login>`、本地目录、`snapshot-bundle.json` 或单条导出证明（支持 `--offline`、`--diff <file>`、`--pin-head <file>`、`--json`）。 |
| `npx @gitreceipt/cli@0.3.0 export <recordId> --out proof.json` | 导出自包含的单条 PR 离线证明 JSON。 |
| `npx @gitreceipt/cli@0.3.0 archive` | 将 PR `.diff` 下载到本地 GitHub 之外目录（`~/.gitreceipt/archive/<userId>/`）并校验哈希。 |
| `npx @gitreceipt/cli@0.3.0 retract <recordId> --reason=privacy` | 从活跃账本移除指定记录并写入墓碑（需在 `gitreceipt-data` 工作目录或通过 `--dir <路径>` 执行；历史提交不会被自动擦除）。 |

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
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@e4a629761d48caa5e9ac58db61030d57e69951f3 # v0.2.3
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

只要旧版本仍在官方信任策略中保持 `active`，不升级也不会影响现有卡片和验证。发布新版本后，在 `<login>/<login>` 主页仓库里任选一种方式升级即可：

- **Dependabot 自动升级（推荐）：** 安装时带上 `--dependabot`（或在 `.github/dependabot.yml` 中开启 `github-actions` 更新）。工作流中锁定 SHA 末尾保留了 `# v0.3.0` 版本注释，新版本发布后 Dependabot 会自动提升级 PR，点合并即可。
- **通过 CLI 幂等升级：** 在 `<login>/<login>` 仓库里重新执行新版 CLI（自定义过参数时加上 `--overwrite-workflow` 及原有选项；会保留原先的随机定时分钟数，不影响 `gitreceipt-data` 历史账本）：

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.3.0 init --locale=zh-CN --overwrite-workflow
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: upgrade GitReceipt to v0.3.0"
git push
```

- **网页手动升级：** 打开[最新 GitHub Release](https://github.com/gitreceipt/gitreceipt/releases/latest)，把 `.github/workflows/gitreceipt.yml` 里的 `uses:` 行替换为新版本的 40 位 SHA 与 `# vX.Y.Z` 注释并提交即可。

</details>

---

## 六套主题

六套主题均自动适配深浅双色，支持简体中文（`zh-CN`）与英文（`en`），并支持自定义强调色（`--accent`）、精选与置顶代表作 PR（`--featured` / `--pin-prs` / `--with-featured-links`）以及按年份、组织或语言切片（`--year`、`--org`、`--lang`）。默认使用上方展示的 `receipt` 热敏小票样式。[查看英文预览](./README.md#themes) · [在线自定义工坊与主题画廊](https://gitreceipt.org/?lang=zh) · [提交你的主题 PR](docs/THEMES.md)。

### `portfolio`（代表作履历卡）

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/portfolio-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/portfolio-light.zh-CN.svg" />
  <img alt="GitReceipt portfolio 代表作主题预览" src="docs/assets/previews/portfolio-light.zh-CN.svg" />
</picture>

### `stamp`（纪念邮票风）

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/stamp-dark.zh-CN.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/stamp-light.zh-CN.svg" />
  <img alt="GitReceipt stamp 邮票主题预览" src="docs/assets/previews/stamp-light.zh-CN.svg" />
</picture>

<details>
<summary><strong>展开查看另外三套主题</strong>（<code>github</code> · <code>emission</code> 光谱 · <code>rail</code> 分栏）</summary>

<br />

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

</details>

---

## 为什么可信

每张小票背后都有一份公开签名快照。点击小票即可在[在线验证页](https://gitreceipt.org/?lang=zh)纯本地核验，也可以下载后用命令行离线验证：

- **不能本地造假** — 只认官方工作流在 GitHub 云端为对应账号签发的快照
- **事后改不动** — 每次同步都会签名并写入公开透明日志，改一个字符即验证失败
- **支持单条分享** — 可只导出某一条 PR 的证明发给别人离线核验，不暴露其他记录
- **不能倒填日期** — 通过免费的 OpenTimestamps 公共时间戳为摘要盖章，客观证明记录早于对应时间生成
- **官方合并背书** — 网页端合并的 PR 附带 GitHub 官方 GPG 提交签名校验（可选）

> 完整的密码学细节、单条证明格式与威胁模型见专业文档：[协议规范 v0.2](docs/protocol-v0.2.md) · [核心安全规范 v0.1](docs/protocol-v0.1.md)。

### 证明边界

- **只证列出的 PR 属实** — 不评价代码质量，也不宣称包含账号下的全部历史 PR。
- **默认只收公开外部已合并 PR** — 不打分不评级；安装前的历史 PR 会标注为历史回填。
- **撤回不改写旧历史** — 隐藏某条 PR 只会让它不再出现在新小票中，不会自动擦除分支里的旧提交记录。

---

<details>
<summary><strong>开发者与技术文档</strong> — 协议规范、仓库结构与本地开发</summary>

<br />

### 文档索引

- 开放协议规范（`v0.2 Full-Proof`）：[docs/protocol-v0.2.md](docs/protocol-v0.2.md)
- 开放协议规范（`v0.1-lite` 核心）：[docs/protocol-v0.1.md](docs/protocol-v0.1.md)
- 视觉设计系统规范：[DESIGN.md](DESIGN.md)
- 社区主题与矢量艺术投稿指南：[docs/THEMES.md](docs/THEMES.md)
- AI Agent 自动安装协议：[docs/llms-install.md](docs/llms-install.md)

### 工作区结构

```text
packages/
├── protocol/      # 同构协议核（零 Node 依赖）
├── renderer/      # 纯函数深浅双色静态 SVG 渲染器
├── verifier-node/ # Node 验证引擎（collector 与 CLI 复用）
├── verifier-web/  # 浏览器端纯 WebCrypto 验证引擎
├── collector/     # GitHub PR 采集器、签名、锚定与分支发布
└── cli/           # 独立发布的命令行工具（`@gitreceipt/cli`）
apps/
└── verifier/      # 零后端静态官网与在线验证页（GitHub Pages）
```

### 本地开发

需要 **Node.js >= 22.22.2** 及 **Corepack**（`pnpm@12.30.1`）：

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

</details>

## 安全与贡献

- **安全漏洞上报**：如发现验证绕过、工作流注入或 XSS 等安全问题，请按 [SECURITY.md](./SECURITY.md) 通过私密通道上报，勿直接提交公开 Issue。
- **参与贡献**：本地开发与项目边界说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **社区交流**：早期开源分享与交流来自 [LINUX DO](https://linux.do) 社区。

## 开源协议

基于 [MIT License](./LICENSE) 协议开源。

*GitReceipt 为独立开源项目，与 GitHub, Inc. 及 Git 项目无官方隶属或赞助关系。*
