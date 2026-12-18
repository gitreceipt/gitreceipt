开放贡献存证与主页展示系统 — 完整技术设计文档（RFC v0.1）
> 代号说明：下文统一使用 gitprint 作为项目暂定代号（包名、分支名、路径均可在建仓时一键全局替换）。
> 文档边界：本文档覆盖产品定位、协议规范、安全与后量子模型、自动化采集引擎、CLI 与 AI Agent 接入规范；前端与视觉层仅定义业务需求、约束边界与数据接口契约，不锁定具体 UI 样式与交互细节。
> 
一、产品定位与核心不变量
1. 产品定义
一套“表面是高颜值、永不裂图、零污染的 GitHub 开源贡献名片，底层是去中心化、离线可验、后量子就绪的个人贡献存证协议”。
 * 高频入口：替代传统易限流裂图、数据注水的 GitHub Profile Stats 卡片，展示开发者给外部开源项目合入的真实 PR 履历。
 * 底层护城河：在上游删库、转私有、账号注销或平台异常时，开发者手中依然保留完整、不可伪造、可脱离本项目独立验证的历史贡献证据链。
2. 硬性不变量（Hard Invariants）
所有模块的设计与实现必须同时满足以下 6 条约束：
 * 零外部账号与零 PAT：用户侧仅依赖仓库默认 GITHUB_TOKEN 与 GitHub OIDC id-token: write 权限；无需申请 Personal Access Token、无需配置 Secrets、无需注册第三方后端或区块链钱包。
 * 主分支零污染：所有凭证、索引、时间戳证明与静态 SVG 均提交至独立的孤儿分支 gitprint-data，不触碰 main 分支历史，不污染用户的 GitHub 绿格子（Contribution Graph）。
 * 零后端与离线自包含：不运行任何中心化存储或签名服务器；单条凭证内嵌完整证书链与透明日志包含证明，即使本项目停止维护、上游仓库消失，第三方仍可离线完成密码学验真。
 * 协议中立性：协议与存证层只记录并证明客观事实（身份、时间、仓库、PR 状态与内容摘要），不做 Star 权重、代码质量打分或垃圾 PR 过滤；筛选展示完全交由配置层与消费方处理。
 * 后量子密码学敏捷（Crypto-Agility）：所有哈希与签名显式声明算法标识，支持异构多哈希与混合签名共存，通过比特币纯哈希区块高度为经典签名提供抗量子时间护盾。
 * 人类 + AI Agent 双友好（DX + AX）：人类通过单行 CLI 30 秒完成配置；AI 编程助手（Claude Code / Cursor / Codex 等）通过标准化的 llms-install.md 一次性零误差完成部署与验证。
3. 版本范围边界
 * v0.1 必做：GitHub 公开外部 PR 全量回溯与增量归档、防自造假 Reusable Workflow、Sigstore 离线 Bundle、OpenTimestamps 比特币锚定、GitHub web-flow 原生签名采集、上游 404 存活巡检、静态双色 SVG 渲染器接口、npx gitprint init/verify CLI、llms-install.md、零后端验证页数据契约。
 * v0.1 明确不做（预留扩展位）：不公开镜像完整代码 Diff（规避删库/泄密引发的 DMCA 连坐）、不处理私有仓库贡献、不引入代币或自建见证节点网络、不接入非 GitHub 平台。
二、总体架构与 Monorepo 模块契约
系统采用 全栈 TypeScript（pnpm Workspace）。核心收益是 packages/protocol 保持纯函数与平台无关，同一份验真代码可同时运行在 Node（GitHub Actions / CLI）和浏览器（静态验证页），彻底杜绝双端验证逻辑分叉。
1. 端到端数据流
 * 触发与采集：用户主页仓库的定时/手动 Workflow 调用官方固定版本的 Reusable Workflow（sync.yml），在 GitHub 托管 Runner 内拉取用户公开外部 PR 与合并 Commit 原生签名。
 * 封装与签发：将 PR 元数据与 Diff 多重哈希按 RFC 8785 规范化封装为 in-toto Statement，通过 GitHub OIDC 获取短期身份并签发离线自包含的 Sigstore Bundle。
 * 抗量子时间锚定：将本次新增/更新的 完整 Sigstore Bundle 哈希 构造成 Merkle Tree，提交至 OpenTimestamps 日历节点；并在后续调度中自动将历史 pending 证明升级为已确认的比特币区块头路径。
 * 持久化与静态产物：以 github-actions[bot] 身份增量提交至用户仓库的孤儿分支 gitprint-data，同步输出深浅双色静态 SVG 卡片与 index.json。
 * 展示与独立验证：用户 README.md 通过原生 <picture> 直接引用孤儿分支 SVG；点击卡片跳转静态验证页，前端直接拉取 raw.githubusercontent.com 并在本地浏览器调用 packages/protocol 执行 5 维验真。
2. Monorepo 目录与职责边界
gitprint/
├── .github/
│   └── workflows/
│       ├── sync.yml                 # 官方不可变 Reusable Workflow（对外唯一可信采集入口）
│       └── release.yml              # 打包预编译产物、发布 npm 包并生成版本 SHA 清单
├── packages/
│   ├── protocol/                    # 【同构协议核】无 Node/FS 强依赖，双端复用
│   │   ├── src/
│   │   │   ├── schema/              # Zod Schema + 导出标准 JSON Schema
│   │   │   ├── canonicalize.ts      # RFC 8785 (JCS) 规范化序列化
│   │   │   ├── hash.ts              # 异构多哈希（SHA-256 / SHA-384 / SHA3-256）
│   │   │   ├── merkle.ts            # Merkle Tree 构树与 Inclusion Proof 校验
│   │   │   ├── policy.ts            # 算法日落策略与受信任 Collector SHA 白名单
│   │   │   ├── verify-sigstore.ts   # Sigstore Bundle + OIDC X.509 扩展声明校验
│   │   │   ├── verify-ots.ts        # OpenTimestamps 路径校验与区块高度核验接口
│   │   │   ├── verify-gpg.ts        # GitHub web-flow Commit GPG 签名离线验证
│   │   │   └── verify.ts            # 统一验证入口，输出 5 维 VerificationReport
│   │   └── trust-roots/             # 固化的 Sigstore TUF Root、GitHub web-flow 公钥、策略表
│   ├── collector/                   # 【采集与归档引擎】打包为单文件 JS 供 sync.yml 直接执行
│   │   └── src/
│   │       ├── github-graphql.ts    # 时间二分切片回溯 + 增量查询 + 限流退避
│   │       ├── diff-fetcher.ts      # Diff 拉取、大小保护与三重哈希计算
│   │       ├── commit-receipt.ts    # 提取合并 Commit 原始对象头与 web-flow gpgsig
│   │       ├── upstream-probe.ts    # 分批轮询历史 PR 上游存活状态
│   │       ├── signer.ts            # OIDC + Fulcio + Rekor 离线 Bundle 签发
│   │       ├── ots-manager.ts       # OTS 批次提交 + 历史 pending 自动升级
│   │       ├── store.ts             # 孤儿分支读写、manifest/index 生成、条件提交判定
│   │       └── main.ts              # 环境变量校验与流水线编排入口
│   ├── renderer/                    # 【纯函数静态渲染器】无浏览器截图依赖，毫秒级出图
│   │   └── src/
│   │       ├── types.ts             # 严格输入契约（RenderInput）
│   │       ├── escape.ts            # SVG XML 安全转义与文本截断
│   │       ├── themes/              # 主题插槽（github / swiss / terminal，具体视觉后续打磨）
│   │       └── render.ts            # 输出 light/dark 双 SVG 字符串及可选 Markdown 片段
│   └── cli/                         # 【开发者 CLI】npx gitprint init / verify / doctor
├── apps/
│   └── verifier/                    # 【零后端静态站点】仅在本设计中定义需求与接口（后续由 AI 打磨）
└── docs/
    ├── protocol-v0.1.md             # 面向第三方实现者的开放协议规范
    └── llms-install.md              # 面向 AI Agent 的零歧义自动配置协议

三、开放贡献凭证协议与存储规范（v0.1）
1. 孤儿分支目录结构（用户仓库 gitprint-data 分支）
gitprint-data (orphan branch)
├── cards/
│   ├── summary-light.svg            # 浅色静态主页卡片
│   └── summary-dark.svg             # 深色静态主页卡片
├── ledger/
│   ├── manifest.json                # 账本元信息、同步水位、统计摘要、上游巡检状态
│   ├── index.json                   # 扁平 PR 索引（供前端与渲染器首屏秒开，无需遍历单条凭证）
│   └── records/
│       └── PR_kwDOxxxx.json         # 单条自包含贡献凭证（以不可变 GraphQL node_id 命名）
└── proofs/
    ├── batches/
    │   └── 2026-12-18T0200Z.json   # 当次批次的 Merkle 叶子映射与根哈希
    └── ots/
        └── 2026-12-18T0200Z.ots    # 对应批次 Merkle Root 的 OpenTimestamps 二进制证明

> 规范化铁律：任何参与哈希计算、Merkle 叶子构建或签名验真的 JSON 对象，均必须经过 RFC 8785（JSON Canonicalization Scheme, JCS） 序列化后再编码为 UTF-8 字节流。
> 
2. 单条贡献凭证结构（ledger/records/<node_id>.json）
{
  "schema": "https://gitprint.dev/envelope/v0.1",
  "recordId": "PR_kwDOExample123",
  "revision": 1,
  "canonicalization": "rfc8785",
  "bundle": {
    "mediaType": "application/vnd.dev.sigstore.bundle.v0.3+json",
    "verificationMaterial": {
      "x509CertificateChain": {
        "certificates": [{ "rawBytes": "<Fulcio X.509 短期证书 Base64>" }]
      },
      "tlogEntries": [
        {
          "logIndex": "123456789",
          "integratedTime": "1766023210",
          "inclusionProof": { "...": "完整 Rekor Merkle 包含证明，支持离线验真" },
          "inclusionPromise": { "signedEntryTimestamp": "<SET Base64>" }
        }
      ]
    },
    "dsseEnvelope": {
      "payloadType": "application/vnd.in-toto+json",
      "payload": "<in-toto Statement JSON 的 Base64>",
      "signatures": [
        {
          "keyid": "",
          "sig": "<Sigstore ECDSA-P256 签名 Base64>"
        }
      ]
    }
  },
  "extraSignatures": [],
  "temporalAnchors": [
    {
      "type": "opentimestamps",
      "batchId": "2026-12-18T0200Z",
      "target": "canonical_bundle",
      "leafHashAlgo": "sha256",
      "leafDigest": "<JCS(bundle) 的 SHA-256 十六进制>",
      "batchPath": "proofs/batches/2026-12-18T0200Z.json",
      "otsPath": "proofs/ots/2026-12-18T0200Z.ots",
      "status": "confirmed",
      "bitcoinBlockHeight": 890123,
      "bitcoinBlockTime": "2026-12-18T03:18:42Z"
    }
  ],
  "latestObservation": {
    "checkedAt": "2026-12-18T02:00:00Z",
    "upstreamStatus": "alive",
    "goneDetectedAt": null,
    "lastKnownRepoFullName": "org/awesome-repo"
  }
}

 * extraSignatures 槽位定义：预留给未来 ML-DSA（FIPS 204）、SLH-DSA（FIPS 205）或独立见证节点（如 zkTLS 公证人）的附加签名数组。每个元素包含 algorithm、signer、signedTarget（固定为 dsse_payload 或 canonical_bundle）、signature 与 verificationMaterial。
 * temporalAnchors 锚定对象：明确将 target 锁定为 canonical_bundle（即对包含签名、证书链与透明日志证明的完整 bundle 求哈希），而不是只锚定明文 JSON。
3. 解码后的 in-toto Statement 载荷规范
{
  "_type": "https://in-toto.io/Statement/v1",
  "subject": [
    {
      "name": "github:pr:PR_kwDOExample123",
      "digest": {
        "sha256": "<PR .diff 原文 SHA-256>",
        "sha384": "<PR .diff 原文 SHA-384>",
        "sha3_256": "<PR .diff 原文 SHA3-256>"
      }
    }
  ],
  "predicateType": "https://gitprint.dev/schemas/github-pr/v0.1",
  "predicate": {
    "capturedAt": "2026-12-18T02:00:00Z",
    "collector": {
      "workflowRef": "your-org/gitprint/.github/workflows/sync.yml@v0.1.0",
      "workflowSha": "<Reusable Workflow 40位 Commit SHA>",
      "apiOrigin": "https://api.github.com"
    },
    "contributor": {
      "platform": "github",
      "userId": 12345678,
      "loginAtCapture": "alice",
      "accountType": "User"
    },
    "repository": {
      "repoId": 87654321,
      "nodeId": "R_kgDOExample",
      "fullNameAtCapture": "org/awesome-repo",
      "ownerId": 55667788,
      "ownerType": "Organization",
      "isExternal": true,
      "starsAtCapture": 14200,
      "primaryLanguage": "TypeScript",
      "licenseSpdx": "MIT"
    },
    "pullRequest": {
      "nodeId": "PR_kwDOExample123",
      "number": 402,
      "title": "fix: resolve worker pool leak on timeout",
      "state": "MERGED",
      "createdAt": "2026-11-02T10:15:00Z",
      "mergedAt": "2026-11-05T14:22:00Z",
      "closedAt": "2026-11-05T14:22:00Z",
      "baseRefName": "main",
      "headCommitSha": "1111aaaa...",
      "mergeCommitSha": "2222bbbb...",
      "additions": 84,
      "deletions": 19,
      "changedFiles": 3,
      "diffStatus": "hashed",
      "diffSizeBytes": 4820,
      "githubWebFlowReceipt": {
        "available": true,
        "commitSha": "2222bbbb...",
        "rawCommitPayload": "<去除 gpgsig 行后的原始 Git commit 对象文本>",
        "gpgSignature": "-----BEGIN PGP SIGNATURE-----..."
      }
    },
    "privateArchive": null
  }
}

 * diffStatus 枚举：hashed（正常拉取并计算三重哈希）、too_large（超过 GitHub Diff 接口体积上限，不填充假哈希，改为记录 mergeCommitSha 与 headCommitSha）、unavailable（上游已删或不可读）。
 * PR 生命周期冻结规则：
   * 当 PR 处于 OPEN 状态时，v0.1 默认仅采集 MERGED PR（或可选配置 include_open: false 默认关闭），避免草稿 PR 频繁变动造成大量重复签名与噪音。
   * 一旦 MERGED PR 被签发归档，其核心 bundle 视为不可变快照；后续巡检若发现仓库改名、Star 变化或上游 404，仅更新外部非签名元数据 latestObservation 与 index.json，不破坏原始签名与历史 OTS 锚定。
4. manifest.json 与 index.json 契约（供渲染器与前端直读）
ledger/manifest.json：
{
  "schema": "https://gitprint.dev/manifest/v0.1",
  "generatedAt": "2026-12-18T02:00:00Z",
  "contributor": {
    "userId": 12345678,
    "login": "alice"
  },
  "syncState": {
    "backfillCompleted": true,
    "lastIncrementalCursor": "2026-12-18T02:00:00Z",
    "probeCursorIndex": 40
  },
  "stats": {
    "totalExternalMergedPRs": 48,
    "uniqueExternalRepos": 19,
    "anchoredRecords": 46,
    "pendingAnchorRecords": 2,
    "upstreamAliveRepos": 18,
    "upstreamGoneRepos": 1,
    "latestConfirmedBitcoinBlock": 890123
  },
  "policyVersion": "2026.12"
}

ledger/index.json：数组结构，每条仅包含首屏列表展示与筛选所需字段（recordId、repoFullName、repoId、starsAtCapture、primaryLanguage、prNumber、title、mergedAt、additions、deletions、anchorStatus、bitcoinBlockHeight、hasWebFlowReceipt、upstreamStatus、recordPath），确保 500 条贡献下文件体积仍保持在 150 KB 以内，前端首屏毫秒级渲染。
5. Merkle 批次文件（proofs/batches/<batchId>.json）
{
  "schema": "https://gitprint.dev/merkle-batch/v0.1",
  "batchId": "2026-12-18T0200Z",
  "hashAlgorithm": "sha256",
  "merkleRoot": "<64位十六进制根哈希>",
  "otsPath": "proofs/ots/2026-12-18T0200Z.ots",
  "leaves": [
    {
      "recordId": "PR_kwDOExample123",
      "leafDigest": "<JCS(bundle) 的 SHA-256>"
    }
  ]
}

 * 树构建规范：叶子节点按 recordId 字典序排序；内部节点拼接采用域分离前缀（叶子 0x00 || rawLeafBytes，内部节点 0x01 || left || right），防御二阶原像攻击（Second-Preimage Attack）。
四、安全模型、信任边界与后量子迁移机制
1. 威胁模型与硬防御矩阵
| 威胁场景 | 攻击方式 | 防御机制 |
|---|---|---|
| 用户伪造假贡献 | 修改采集脚本伪造给顶级仓库合入的 PR，再调用 Sigstore 自签 | 验证器强校验 Fulcio 证书中的 OIDC 扩展：runner_environment 必须为 github-hosted；job_workflow_ref 与 job_workflow_sha 必须命中受信任的官方发布 SHA 白名单（注意校验 job_workflow_ref 而非调用者的 workflow_ref）。 |
| 冒充他人履历 | Alice 在自己仓库运行官方工作流，试图抓取 torvalds 的贡献并归档 | 采集器禁止接受外部传入的目标用户名，强制以当前上下文的 github.repository_owner_id 定位用户；验证器强校验 predicate.contributor.userId === cert.repository_owner_id。 |
| 工作流输入注入 | 在用户 YAML 的 with: 中注入恶意 Shell 字符或重定向 API 地址 | sync.yml 严禁在 run: 中直接插值 ${{ inputs.* }}，全部通过 env: 传入 Node 进程并经 Zod 严格白名单校验；代码中硬编码 [https://api.github.com](https://api.github.com)。 |
| 自己建库刷数据 | 创建小号/个人测试库向自己提 PR 刷数字 | 协议如实标记 isExternal = (repo.ownerId !== contributor.userId)；采集器默认仅收录 isExternal === true 且非 Fork 自建测试的公开合并 PR（同时在展示层支持用户配置 min_stars 与黑名单过滤）。 |
| 改名与账号抢注 | 开发者或仓库改名，或原账号注销后被他人抢注同名 | 所有主键、归档文件名与身份校验均绑定不可变 ID（userId、repoId、pr.nodeId）；用户名与仓库名仅作快照记录。 |
| 官方 Tag 遭劫持 | 维护者账号泄露导致 @v0.1.0 Tag 被指向恶意提交 | 推荐并由 CLI/llms-install.md 默认生成 @<40位-commit-sha> 固定引用；policy.ts 的受信任收集器白名单以不可变 Commit SHA 为准。 |
| 60 天调度静默停摆 | GitHub 在默认分支连续约 60 天无提交时可能自动禁用定时 schedule | 卡片与验证页在距离 manifest.generatedAt 超过 45 天时触发温和的过期状态提示；提供文档说明一键手动触发或外部保活唤醒方案。 |
| SVG XSS 注入 | 恶意上游仓库名或 PR 标题包含脚本标签或畸形实体 | 渲染器强制 XML 实体转义、长度截断，禁用 <script>、<foreignObject>、事件属性及外链资源。 |
2. OIDC 证书强校验清单（verify-sigstore.ts）
验证器解码 bundle.verificationMaterial 中的 Fulcio X.509 证书并校验 Rekor 包含证明后，必须同时核对以下 5 项声明（借助 @sigstore/verify 与官方标准扩展 OID 解析，不手写脆弱的正则匹配）：
 * 签发者（OIDC Issuer）：严格等于 [https://token.actions.githubusercontent.com](https://token.actions.githubusercontent.com)。
 * 运行环境（Runner Environment）：严格等于 github-hosted（剔除用户自托管 Runner 劫持 API 响应的可能）。
 * 被调工作流引用与哈希（job_workflow_ref & job_workflow_sha）：精确匹配 algorithm-policy.json 中经审计的官方 sync.yml Commit SHA。
 * 身份一致性（repository_owner_id）：等于 predicate.contributor.userId。
 * 时间一致性：Fulcio 证书有效时间窗必须包含 Rekor 日志集成时间 integratedTime，且与 predicate.capturedAt 偏差在合理窗口内（如 30 分钟以内）。
3. GitHub web-flow 原生签名佐证（verify-gpg.ts）
凡通过 GitHub 网页端执行 Merge / Squash / Rebase 合入的 PR，合并 Commit 通常携带 GitHub 官方 web-flow 密钥的 GPG 签名：
 * 采集：通过 Git Data API 读取 mergeCommitSha 对应的原始 Commit 对象，拆出不含 gpgsig 头的原始载荷与 PGP 签名块。
 * 验证：使用固化在 trust-roots/ 中的 GitHub 官方 web-flow 公钥离线验签。
 * 定位：属于高强度加分佐证。若维护者是在本地命令行合并推送（无 web-flow 签名），验证结果记为 absent，绝不因此判定凭证无效。
4. 后量子安全与算法日落策略（algorithm-policy.json）
针对量子计算及 AI 辅助密码分析对经典非对称加密（ECDSA / RSA）的潜在冲击，系统采用三层防御：
 * 纯哈希时间护盾：OpenTimestamps 依赖 SHA-256 哈希链与比特币工作量证明区块头（不受 Shor 算法破坏）。因为锚定目标覆盖完整 Sigstore Bundle，只要比特币出块高度早于某签名算法宣告失效的高度，历史签名便无法在事后被伪造插入历史时间线。
 * 异构多哈希：Diff 摘要并行计算 sha256（生态兼容）、sha384（192-bit 抗量子强度）与 sha3_256（Keccak 海绵结构，隔离 SHA-2 家族结构风险）。
 * 声明式算法日落表：
{
  "policyVersion": "2026.12",
  "signatures": {
    "ecdsa-p256-sha256": {
      "status": "active",
      "sunsetBitcoinHeight": null,
      "replacement": ["ml-dsa-65", "slh-dsa-sha2-128s"]
    },
    "rsa-2048-pgp": {
      "status": "active",
      "sunsetBitcoinHeight": null
    },
    "ml-dsa-65": { "status": "reserved" },
    "slh-dsa-sha2-128s": { "status": "reserved" }
  },
  "trustedCollectors": [
    {
      "workflowRefPrefix": "your-org/gitprint/.github/workflows/sync.yml@",
      "allowedCommitShas": []
    }
  ]
}

算法日落判定规则：
 * 当 sunsetBitcoinHeight 为 null 时：按常规验签逻辑返回 pass 或 fail。
 * 当 sunsetBitcoinHeight 设为具体区块高度 H 时：
   * 验签通过且存在有效 OTS 证明满足 bitcoinBlockHeight 小于 H → 返回 historical_valid（历史有效，算法失效前已锚定）。
   * 无有效 OTS 证明或 bitcoinBlockHeight 大于等于 H → 返回 rejected_deprecated_algo。
5. 统一 5 维验证报告契约（VerificationReport）
不输出单一的 Verified 布尔值，CLI 与未来前端均严格渲染以下结构：
export interface VerificationReport {
  recordId: string;
  overallGrade: 'strong' | 'partial' | 'historical_valid' | 'invalid';
  verifiedAt: string;
  dimensions: {
    collectorIntegrity: {
      status: 'pass' | 'fail';
      runnerEnvironment: string | null;
      workflowSha: string | null;
      ownerMatchesContributor: boolean;
    };
    cryptographicSignature: {
      status: 'pass' | 'historical_valid' | 'rejected_deprecated_algo' | 'fail';
      algorithms: string[];
      rekorLogIndex: string | null;
      rekorIntegratedTime: string | null;
      tufRootVersion: string;
    };
    temporalAnchor: {
      status: 'confirmed' | 'pending' | 'missing' | 'fail';
      bitcoinBlockHeight: number | null;
      bitcoinBlockTime: string | null;
      coversFullBundle: boolean;
      blockHeaderSource: 'offline_spv' | 'public_esplora_api' | 'unverified_header';
    };
    originReceipt: {
      status: 'verified' | 'absent' | 'fail';
      type: 'github-web-flow-gpg' | 'none';
    };
    upstreamStatus: {
      status: 'alive' | 'gone' | 'unknown';
      checkedAt: string | null;
      goneDetectedAt: string | null;
    };
  };
  warnings: string[];
}

五、采集流水线与自动化工程实现
1. 用户侧最小配置（15 行以内）
用户在 <username>/<username> 仓库放置 .github/workflows/gitprint.yml：
name: GitPrint Sync

on:
  schedule:
    - cron: '17 2 * * *' # init CLI 随机分配分钟数，避免全球用户整点雪崩
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  sync:
    uses: your-org/gitprint/.github/workflows/sync.yml@<pinned-40-char-sha> # v0.1.0
    with:
      theme: github
      min_stars: 0
      top_repos: 5

2. 官方 Reusable Workflow 执行策略（sync.yml）
 * 预编译防漂移：collector 与 renderer 在发布阶段打包成带哈希校验的单文件 Bundle（或固定版本 Composite Action），sync.yml 运行时不执行在线 npm install，确保 10 秒内冷启动且零供应链依赖漂移。
 * 并发锁：配置 concurrency: { group: gitprint-${{ github.repository }}, cancel-in-progress: false }，避免定时任务与手动触发并发推送冲突。
3. 核心工程算法细节
 * 突破 GitHub Search API 1,000 条上限的二分切片回溯
   * 首次全量回溯（backfillCompleted === false）按时间窗口查询 author:<login> is:pr is:merged is:public created:YYYY-MM-DD..YYYY-MM-DD。
   * 从账号创建年份起按年度切分；若某区间 issueCount 大于 900，自动二分拆分为半年/季度/月度直至小于 900 再分页拉取。
   * 单次运行设置 10 分钟软超时保护：接近上限时先将已采集、签名并提交 OTS 的批次安全落盘并记录游标，下次调度无缝断点续传。
 * 增量同步与幂等去重
   * 回溯完成后，每次仅查 updated:>=<lastIncrementalCursor>（回退 24 小时重叠窗口防时钟边界漏单），通过 recordId 去重，已冻结的 MERGED 记录不重复签发。
 * 上游存活分层巡检（极低 API 消耗）
   * 每次运行从 index.json 中轮询取出 50 条最久未检记录的 pr.nodeId，用单个 GraphQL nodes(ids: [...]) 请求批量查询存活状态。
   * 某节点返回 null 或 repository.isPrivate === true 时，发起一次轻量 REST 复核（区分临时 5xx 故障与真实 404）；确认不可达后仅更新 latestObservation.upstreamStatus = 'gone' 与 goneDetectedAt。
 * OpenTimestamps 双阶段容错状态机
   * 阶段 1（升级历史）：扫描 manifest / index 中状态为 pending 的 .ots 批次，调用日历节点执行 upgrade。若拿到完整比特币区块证明，覆盖保存 .ots，回写对应记录的 bitcoinBlockHeight 与 status = 'confirmed'。
   * 阶段 2（提交新批次）：若本次有新签发的 record，对所有新记录的 JCS(bundle) 计算 SHA-256，构建域分离 Merkle Tree，并发提交至 OTS 公共日历池保存 pending .ots。若日历节点全线超时，记录告警但不阻塞卡片渲染与凭证保存，下次运行自动补交。
 * 条件提交与零污染孤儿分支写入
   * 使用独立工作目录初始化或检出 gitprint-data 孤儿分支，严格禁止与 main 存在共同祖先。
   * Git Author/Committer 固定为 github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>。
   * 计算本次产出文件与分支现有文件的差异；仅在存在新记录、OTS 升级、上游存活变化或主题配置变更时才执行 Commit & Push，无变化则静默退出。
六、人类与 AI Agent 零门槛接入设计（DX & AX）
1. 人类 CLI（npx gitprint）
提供三个子命令，零全局安装依赖：
 * npx gitprint init
   * 自动检测当前 Git 目录及 remote，识别 <username>/<username>（非主页仓库给出明确提示并允许确认继续）。
   * 极简 3 步交互（支持 --yes 全默认非交互模式，也方便脚本/AI 调用）：选择主题（github / swiss / terminal）、设置展示最小 Star 过滤阈值、选择是否在 README.md 顶部自动插入卡片片段。
   * 幂等生成 .github/workflows/gitprint.yml（自动带入最新审计通过的 40 位 Commit SHA，并随机生成 cron 分钟数）。
   * 幂等向 README.md 注入 <picture> 卡片代码（包裹在 <!-- GITPRINT:START --> 与 <!-- GITPRINT:END --> 之间，二次执行可无损更新而不重复插入）。
   * 若环境检测到 gh CLI 已登录，提示一键 git push 并自动触发首次 gh workflow run gitprint.yml。
 * npx gitprint verify <path-or-username>
   * 支持传入本地目录（完全断网离线验真）或 GitHub 用户名（拉取公开分支后本地验真），支持 --diff <file.diff> 附加本地 Diff 哈希核对，输出终端结构化 5 维报告与 --json 机器可读输出。
 * npx gitprint doctor
   * 一键排查常见问题：工作流权限是否缺失 id-token: write、gitprint-data 分支是否已创建、距离上次同步是否超过 45 天、OTS 是否卡在 pending。
2. AI Agent 自动安装协议（docs/llms-install.md）
专门为 Claude Code、Cursor、Codex 等 AI 编程助手设计的机器可读规范文件，托管在官网根目录 /llms-install.md 并在 README 顶部提供一键复制 Prompt 按钮。文件必须包含：
 * 明确前置检查清单：检查当前仓库是否为 <username>/<username>、检查工作区是否干净。
 * 禁止行为约束（Guardrails）：明确告知 AI 不要申请或要求用户提供 PAT、不要自行修改官方 Reusable Workflow 地址或移除 Commit SHA 固定版本、不要在 main 分支创建任何数据文件。
 * 确定性模板与执行命令：优先建议 AI 执行 npx gitprint init --yes --theme=github，若无 Node 环境则给出精确的 15 行 YAML 与 README.md 注入文本。
 * 收尾自检步骤：要求 AI 推送后检测 Workflow 运行状态（若装有 gh 则轮询至首个 SVG 生成成功），并向用户输出预览链接与验证页地址。
七、前端与视觉展示需求规格（仅定义需求，不做 UI 设计）
> 本节仅约束功能需求、平台限制与数据输入/输出契约，视觉排版、配色微调与组件实现留待后续由 AI 专项打磨。
> 
需求 A：GitHub 主页静态 SVG 卡片（packages/renderer）
1. 平台硬约束（GitHub camo 代理限制）
 * 纯静态自包含 SVG，禁止任何 <script>、<foreignObject>、CSS 动画依赖外部资源或外部 Web Font（仅用系统无衬线 + 等宽字体栈）。
 * GitHub 会剥离 SVG 内部子元素超链接，卡片作为单一整体由外层 <a> 标签包裹跳转至验证页。
 * 必须成对生成 summary-light.svg 与 summary-dark.svg，由 README.md 的 <picture> 按系统深浅模式自动切换。
2. 必备信息需求
 * 核心指标区：外部合并 PR 总数、参与外部开源仓库数、已锚定存证占比、上游存活仓库占比。
 * 代表贡献区：展示 Top N（默认 4~5 个，由配置控制）外部仓库名称、合入 PR 数量、Star 数量（或上游已消失/已归档的醒目标记）。
 * 克制的信任指纹：卡片角落以极简低噪方式展示存证状态（例如 Sigstore 已签发 + 比特币最新锚定区块高度，或 OTS Pending / 超过 45 天未同步的 Stale 提醒），绝不使用夸张的徽章或虚假评级（如 A+）。
3. 视觉调性要求与主题插槽
 * 整体对齐 GitHub Native / Linear / Vercel 的克制、高信息密度现代工程审美，挂在主页上无广告感、无违和感。
 * renderer 暴露统一 RenderInput（直接接收 manifest.json、index.json 和用户 theme 配置），预留 3 套主题插槽：github（默认原生融入）、swiss（极简网格排版）、terminal（极客终端风）。
需求 B：零后端独立履历与离线验证页（apps/verifier）
1. 部署与架构需求
 * 100% 纯静态前端应用（可部署在 Cloudflare Pages / GitHub Pages，零服务端数据库与 API 代理）。
 * 核心密码学验真必须直接复用 packages/protocol 在用户浏览器本地执行，不能依赖任何中心化验证后端。
2. 核心页面与用户流程需求
 * 公开个人开源履历页（/?u=<username>）：
   * 并发拉取 [raw.githubusercontent.com/](https://raw.githubusercontent.com/)<u >/<u>/gitprint-data/ledger/manifest.json 与 index.json。
   * 展示个人完整外部开源贡献概览、按仓库/年份/语言/上游存活状态筛选与搜索。
   * 对已检测为 upstreamStatus === 'gone' 的记录提供明确但克制的“上游仓库已不可访问，以下为历史归档存证”提示。
 * 单条 PR 5 维证据链检视面板：
   * 点击任意 PR 时按需拉取对应 records/<node_id>.json、batches/<batchId>.json 与 .ots 文件。
   *在浏览器实时执行验真，分维度直观呈现 VerificationReport 的全部 5 个维度（采集环境完整性、密码学签名与算法状态、比特币时间锚定、GitHub 原生 web-flow 收据、上游存活状态）以及任何告警信息。
   * 必须透明标注比特币区块头的验证来源（例如通过公共 Esplora API 交叉核对的区块头哈希与高度，不误导用户以为浏览器内运行了全节点）。
 * 本地离线拖放核验模式（/verify）：
   * 允许用户在完全不连 GitHub 的情况下，将本地保存的凭证 .json、.ots 文件拖入页面完成验真。
   * 支持拖入本地私存的 .diff 补丁文件，在浏览器本地计算 sha256 / sha384 / sha3_256 并与凭证中的公开 subject.digest 进行一致性比对（全程文件不出浏览器，用于面试/背调时的选择性披露举证）。
 * 安装引导页（/）：
   * 面向人类开发者展示一键 npx gitprint init 命令与效果演示；
   * 面向 AI 时代开发者提供显眼的 Copy Prompt for AI Agent 按钮（直连 /llms-install.md）。
八、工程落地路线图与验收标准（DoD）
| 里程碑 | 聚焦范围 | 硬性验收标准（Definition of Done） |
|---|---|---|
| M1：协议核与单测 | packages/protocol | 完成 Zod Schema、RFC 8785 JCS、三重哈希、域分离 Merkle Tree、算法日落策略表及 5 维验证器；单元测试覆盖：正常验签、篡改载荷报错、伪造 job_workflow_sha 拒签、ownerId 冒充拒签、日落高度前后分别输出 historical_valid 与 rejected_deprecated_algo。 |
| M2：采集器与工作流 | packages/collector + sync.yml | 完成 GraphQL 二分切片回溯、Diff 哈希、web-flow GPG 提取、Sigstore 离线 Bundle 签发、OTS 双阶段提交与自动升级、上游 nodes 批量巡检、孤儿分支条件提交；在测试账号主页跑满 24 小时，确认零 main 分支污染、零绿格子污染且 .ots 自动升级出比特币区块高度。 |
| M3：CLI 与 AX 接入 | packages/cli + renderer 骨架 + llms-install.md | 实现 init / verify / doctor 与基础可用版 SVG 渲染；分别用真人手动与 Claude Code / Cursor 实测配置全新测试主页，均能在 1 分钟内零报错跑通并挂出双色卡片。 |
| M4：视觉与验证页打磨 | packages/renderer 精修 + apps/verifier | 基于第七节需求交给 AI 专项打磨 3 套高颜值 SVG 主题与静态验证站点，并在真实主页和模拟上游删库（404）场景下完成端到端演示后公开发布。 |
v0.2+ 演进预留接口（不破坏 v0.1 协议兼容）
 * 私有完整 Diff 加密备份：利用 predicate.privateArchive 预留字段，支持用户可选将加密 Diff 存至个人私有仓库或本地归档，配合 /verify 实现隐私合规的完整代码举证。
 * 后量子混合签名升级：当公共 Sigstore 或后量子见证服务支持 ML-DSA / SLH-DSA 时，通过 extraSignatures 数组无痛追加后量子签名，无需废弃 v0.1 Schema。
 * 独立来源佐证扩展：接入 GH Archive 按小时精确抽查与 TLSNotary（zkTLS）无状态公证证明作为高阶佐证来源。
 * 跨平台适配器：保持 in-toto 与 envelope 不变，仅新增 gitlab-mr/v0.1、codeberg-pr/v0.1 载荷类型即可统一多平台开源履历。

九、v0.1 实施修订与工程落地补充规范（Addendum）
> 修订优先级声明：本节为开工前针对平台机制与双端同构落地的工程修正补丁。当本节约束与前文（第一至八节）存在细节差异时，代码实现与 AI Agent 自动化编码一律以本节为准。
> 
1. 同构协议核（packages/protocol）零 Node 依赖选型
 * 隔离 Node 专属包：官方 `@sigstore/sign`、`@sigstore/bundle` 与 `@sigstore/verify` 因强耦合 Node 原生 `crypto` 与 `Buffer`，仅允许在运行于 GitHub Runner / 本地 CLI 的 `packages/collector` 或 Node 侧对拍测试中使用，**严禁引入 `packages/protocol`**，确保前端静态站点（`apps/verifier`）零 Polyfill 直接打包。
 * 统一 WebCrypto 同构技术栈（兼容 Node 20+ 与现代浏览器）：
   * 异构多哈希与 Merkle 计算：统一采用纯 JS 零依赖的 `@noble/hashes`（覆盖 `sha256`、`sha384`、`sha3_256`）。
   * X.509 证书链与 OIDC 扩展解析：采用 `@peculiar/x509` 配合全局 `crypto.subtle`（WebCrypto API）校验 Fulcio 证书链、ECDSA-P256 签名、Rekor Merkle Inclusion Proof 与 Signed Entry Timestamp（按 Sigstore Fulcio 标准 OID 命名空间 `1.3.6.1.4.1.57264.1.*` 提取 `runner_environment`、`job_workflow_ref`、`job_workflow_sha` 与 `repository_owner_id`）。
   * OpenPGP 离线验签（`verify-gpg.ts`）：仅封装轻量化公钥验签路径，不引入完整密钥生成或加密套件。

2. 用户侧工作流首次推送即时出图（防首日裂图）
修正第五节 `.github/workflows/gitprint.yml` 默认生成模板，补充仅监听工作流文件自身的 `push` 触发条件（同时兼容 `main` 与 `master`）。确保人类或 AI Agent 首次推送配置（以及后续调整主题或过滤参数）后 20 秒内立即触发首次构建并生成 `gitprint-data` 分支与双色 SVG，无需等待次日凌晨定时任务或强制依赖本地 `gh` CLI：

```yaml
name: GitPrint Sync

on:
  push:
    branches: [main, master]
    paths:
      - '.github/workflows/gitprint.yml'
  schedule:
    - cron: '17 2 * * *' # init CLI 随机分配分钟数，避免整点限流雪崩
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  sync:
    uses: your-org/gitprint/.github/workflows/sync.yml@<pinned-40-char-sha> # v0.1.0
    with:
      theme: github
      min_stars: 0
      top_repos: 5
```

3. Reusable Workflow 跨仓预编译加载与双提交锁哈希发布
由于被调 Reusable Workflow 运行时默认不挂载官方仓库源码，且 Git Commit 无法在单次提交内硬编码自身的 Commit SHA，采用“同仓内部 Action + 双步提交锁定”机制实现零 `npm install` 冷启动与完整不可变哈希链：
 * 内部运行载体：主仓新增 `.github/actions/runner/action.yml`（`runs.using: 'node20'`）及预编译单文件产物 `dist/index.js`（内聚 `collector` 与 `renderer`）。
 * 发版锁哈希流水线（`release.yml`）：
   1. 提交 A（`C_bundle`）：编译打包生成 `.github/actions/runner/dist/index.js` 并提交，获得确定的 40 位 `C_bundle_sha`。
   2. 提交 B（`C_release`）：将 `.github/workflows/sync.yml` 内部的执行步骤更新为 `uses: your-org/gitprint/.github/actions/runner@<C_bundle_sha>` 并提交打标。
 * 信任锚点：`C_release` 的 40 位 SHA 即为对外发布的官方固定引用 SHA，并写入下一版 `algorithm-policy.json` 的 `allowedCommitShas` 白名单；从被调工作流到执行二进制形成无可变引用的单向哈希闭环。

4. GitHub web-flow 原生签名精确采集与多代公钥环（Keyring）
 * 禁止手拆 Git 对象文本：修正第三、四节 `githubWebFlowReceipt` 采集方式。采集器不再自行拼接或正则剥离 `gpgsig` 头，直接读取 GitHub GraphQL `Commit.signature`（或 REST Git Commits API 的 `verification` 对象）原生返回的精确 `payload` 字符串与 `signature` 签名块，分别填入 `rawCommitPayload` 与 `gpgSignature`，规避尾部换行符或编码头差异导致的验签假阴性。
 * 多算法历史公钥环：GitHub 官方 `web-flow` 签名密钥经历过算法与密钥轮换（如早期 RSA 密钥与现役 Ed25519 密钥）。`packages/protocol/trust-roots/` 必须固化来自官方 `https://github.com/web-flow.gpg` 的多公钥环（按 PGP Key ID / 指纹索引匹配历史与现役公钥），并在 `algorithm-policy.json` 的 `signatures` 表中同步增补：
   ```json
   "ed25519-pgp": {
     "status": "active",
     "sunsetBitcoinHeight": null
   }
   ```

5. 无状态确定性上游巡检（解除静默退出与游标死锁）
 * 移除有状态巡检游标：废弃第三节 `ledger/manifest.json` 中的 `syncState.probeCursorIndex` 字段。
 * 日期取模确定性切片：每次运行将 `index.json` 按 `recordId` 字典序排列后以 50 条为一批，按 UTC 天数计算当日巡检分片：`batchIndex = Math.floor(Date.now() / 86400000) % totalBatches`。即使当日无任何 Git 提交静默退出，次日调度依然自动推进至下一分片，实现全量均匀轮询。
 * 零噪音写回策略：当巡检结果为 `alive` 且与原记录 `upstreamStatus` 一致时，**不更新**单条 `records/<node_id>.json` 中的 `checkedAt`，避免每日因纯时间戳变动产生无实质意义的 Git 提交；仅当检测到状态发生实质翻转（如 `alive -> gone` 或恢复访问），或当次运行本身已有新 PR / OTS 升级需要提交时，才一并落盘推送。

6. 外部贡献统计语义与产品叙事分层
 * 统计口径显式化：协议层保持 `isExternal = (repo.ownerId !== contributor.userId)` 客观判定不变（即包含向他人仓库及所属 Organization 仓库合入的公开 PR，不含个人名下仓库的自合入 PR）。卡片渲染器与验证页指标文案统一明确标注为 **External Merged PRs**，避免个人独立大库作者误认为数据漏采。
 * 对外传播叙事分层：主仓 README 首屏与官网引导页聚焦高频直接价值（“永不裂图、零 PAT、零主分支污染、专注真实外部 PR 的现代工程名片”），将 Sigstore 透明日志、比特币 OTS 时间锚定与后量子算法日落机制收敛至二级验证面板与协议文档，避免过重的密码学概念抬高普通开发者的初次接入心理门槛。
十、v0.1 评审修订补充规范（Addendum II）

> 修订优先级声明：本节为第九节之后的第二轮工程修正。当本节与第一至九节存在细节差异时，代码实现与 AI Agent 自动化编码一律以本节为准。标注【实施前核实】的条目依赖第三方项目的当前行为，须在 M1 开工前以实测结果确认并回填。

1. Sigstore Bundle 格式与可信时间来源
 * 证书材料：bundle 保持 mediaType v0.3，`verificationMaterial` 使用单个 `certificate` 字段（`{ "rawBytes": "<Fulcio 叶子证书 Base64>" }`），不再使用 `x509CertificateChain`（该字段属 v0.1/v0.2 形态）。第一节与第三节中"内嵌完整证书链"的表述修正为：内嵌叶子证书与透明日志包含证明，Fulcio 根/中间 CA、日志公钥、TSA 证书由 `trust-roots/` 中固化的 trusted root 补全。
 * 可信时间来源抽象：protocol 层定义 `TrustedTimeSource = 'rekor-v1-integrated-time' | 'rfc3161-tsa'`。
   * Rekor v1 条目：使用 `integratedTime`，并校验 inclusionProof 中 checkpoint 的签名（日志公钥取自 trusted root）。
   * Rekor v2 条目：不含 `integratedTime` 与 SET，可信时间取自 `verificationMaterial.timestampVerificationData.rfc3161Timestamps`，并用 trusted root 内的 TSA 证书验签。
   * 两种来源都不存在 → `cryptographicSignature.status = 'fail'`。
 * 第四节第 2 条"时间一致性"改为：Fulcio 证书有效期窗口须包含 `trustedTime`，且 `trustedTime` 与 `predicate.capturedAt` 偏差不超过 30 分钟。
 * 采集端：signer.ts 通过 Sigstore SigningConfig 选择 Fulcio / Rekor / TSA 端点，不硬编码 URL 或日志分片。【实施前核实】`@sigstore/sign` 当前版本对 Rekor v2 与 TSA 的支持程度；若暂不支持，则采集端锁定 Rekor v1 并在 policy 中记录，但验证端仍须同时支持 v1 与 v2。
 * Trust Root 归档：`trust-roots/sigstore/` 按日期累积存放 `trusted_root.<yyyymmdd>.json`，永不删除。验证器按 `trustedTime` 所落入的有效期窗口选择 CA、Rekor 分片（Rekor v2 按年分片）与 TSA 材料。报告中除 `tufRootVersion` 外新增 `trustedRootDate`。

2. 外部贡献判定的补充事实字段
 * 背景：`isExternal = (repo.ownerId !== contributor.userId)` 无法识别用户自建 Organization 下的自合入 PR。协议仍保持中立、不做过滤与打分，仅补充可由消费方自行过滤的客观事实。
 * `predicate.pullRequest` 新增：

```json
"mergedBy": { "userId": 99887766, "loginAtCapture": "maintainer" },
"authorAssociation": "CONTRIBUTOR"
```

 * `authorAssociation` 取 GitHub GraphQL 返回的原始枚举值（OWNER / MEMBER / COLLABORATOR / CONTRIBUTOR / FIRST_TIME_CONTRIBUTOR / FIRST_TIMER / NONE），按采集时刻快照。
 * `predicate.repository` 新增 `createdAt`（ISO 8601）。
 * `ledger/index.json` 每条新增 `authorAssociation`、`selfMerged`（即 `mergedBy.userId === contributor.userId`）、`repoCreatedAt`。体积预算调整为 500 条 ≤ 200 KB（未压缩）；超出时按年份拆分为 `index-<year>.json` 并在 manifest 中登记。
 * 采集器默认行为不变（仍仅收录 `isExternal === true`）。渲染器与验证页默认排除 `selfMerged === true`，用户可配置关闭，口径须在 UI 中显式标注。

3. 单条凭证真正自包含（OTS 材料内嵌）
 * 修正第三节 `temporalAnchors`：每个锚定对象新增以下字段，使单条 record 无需外部 batch / .ots 文件即可完成时间锚验证：

```json
{
  "leafIndex": 7,
  "treeSize": 12,
  "merklePath": ["<hex>", "<hex>"],
  "merkleRoot": "<64 位十六进制>",
  "otsProofBase64": "<.ots 二进制 Base64>"
}
```

 * Merkle 树形与证明格式统一采用 RFC 6962 §2.1：叶子前缀 0x00，内部节点前缀 0x01，n 个叶子按"小于 n 的最大 2 的幂"切分，不复制奇数节点。`merklePath` 即 RFC 6962 审计路径（自底向上，十六进制）。叶子原始字节为 `SHA-256(JCS(bundle))` 的 32 字节原始值，不是十六进制字符串。第三节第 5 条仅规定了域分离前缀、未规定奇数叶子处理，以本条为准。
 * `.ots` 所承诺的摘要必须等于 `merkleRoot` 的原始字节。OTS 升级时同步覆盖 `otsProofBase64`。
 * `batchPath` / `otsPath` 保留为可选的公开审计冗余，验证器优先使用内嵌材料。
 * CLI 新增 `npx gitprint export <recordId> --out <file>`：导出包含 record、内嵌 OTS 与所需 trust-root 版本说明的单文件，可直接拖入 `/verify`，用于面试、背调等离线举证。

4. 新鲜度与心跳语义
 * `manifest.json` 的 `syncState` 新增 `lastHeartbeatAt` 与 `lastProbeAt`；`generatedAt` 在每次产生 Commit 时刷新。
 * 心跳规则：无新 PR / OTS 升级 / 状态翻转时仍静默退出（第五节不变）。但当距 `lastHeartbeatAt` ≥ 30 天时，执行一次仅更新 manifest 与 Ledger Head（见第 5 条）的心跳提交。Stale 阈值保持 45 天，留出 15 天缓冲。
 * 上游巡检新鲜度：单条 `checkedAt` 仍按第九节第 5 条不更新。验证页对上游状态的文案为"不晚于 `lastProbeAt` 的最近一次确认"，不得暗示实时。
 * 回溯进度：`syncState` 新增 `backfillProgress: { "discovered": 480, "signed": 150 }`。`backfillCompleted === false` 时，卡片展示"回溯进行中"，而非 Stale。
 * 60 天调度停摆【实施前核实】：M2 须实测向 `gitprint-data` 分支提交，是否会重置 GitHub 对 schedule 的静默停用计时。若不重置，则在以下方案中择一定稿，并同步更新 init 模板、permissions 与 llms-install.md：
   * 通过 API 重新启用自身 workflow（调用方需额外授予 `actions: write`）；
   * 默认分支周期性提交（违反零污染，仅作为用户显式开启的选项）。

5. 账本检查点（Ledger Head）
 * 动机：manifest.json、index.json 与 SVG 均无签名，用户可自行改写数字或省略记录。新增 `ledger/head.json`，在每次产生 Commit 的运行中（含心跳）由 collector 重新签发。
 * 结构：与第三节 envelope 同构（`bundle` + `temporalAnchors`）。Statement 的 `predicateType` 为 `https://gitprint.dev/schemas/ledger-head/v0.1`，`subject.name` 为 `gitprint:ledger:<userId>`，predicate 如下：

```json
{
  "headSeq": 17,
  "generatedAt": "2026-12-18T02:00:00Z",
  "contributorUserId": 12345678,
  "recordCount": 48,
  "recordsMerkleRoot": "<64 位十六进制>",
  "manifestSha256": "<SHA-256(JCS(manifest))>",
  "indexSha256": "<SHA-256(JCS(index))>",
  "tombstonesSha256": "<SHA-256(JCS(按 recordId 排序的 tombstone 数组))>",
  "prevHeadDigest": "<上一版 head 的 SHA-256(JCS(bundle))，首版为 null>"
}
```

 * `recordsMerkleRoot`：叶子按 `recordId` 字典序排序，叶子数据为 `JCS({"recordId":…,"leafDigest":…})` 的 UTF-8 字节，树形同第 3 条。
 * 锚定：head 的 `SHA-256(JCS(bundle))` 作为额外叶子（`recordId = "HEAD_<headSeq 补零至 6 位>"`）加入当次 OTS 批次。
 * 验证规则：
   * 验证器重算 `SHA-256(JCS(index))` 并与 head 比对，不一致 → `ledger.headStatus = 'index_mismatch'`。
   * 外部合并 PR 数等统计由验证器按已验真的 records 重算，不直接采信 manifest / index。
   * 本地保存过更早 head 时（`verify --pin-head <file>`），沿 `prevHeadDigest` 链检查：记录数减少且无对应 tombstone → `shrunk`。
 * 渲染器在 SVG 的 `<desc>` 中写入 `headSeq` 与 head 摘要前 8 位十六进制，便于第三方比对卡片与账本。SVG 本身不在签名范围内，以验证页结果为准。

6. 信任假设、证明范围与回溯证据语义
 * `docs/protocol-v0.1.md` 必须新增 "Trust Assumptions & Non-Goals" 章节，明确：
   * 证明：在 `capturedAt`，白名单内的官方 collector 于 GitHub 托管 Runner 中，从 GitHub API 取得了 predicate 所述事实；该凭证在 `bitcoinBlockTime` 之前已存在。
   * 不证明：GitHub API 返回内容本身的真实性（GitHub 是事实来源，web-flow 签名仅为部分独立佐证）；代码质量与价值；账号背后自然人的唯一性；账本完整性（用户可省略或删除记录，只有 Ledger Head 能证明某一时点的集合）；回溯 PR 的合并时间（回溯记录的时间锚只证明凭证存在的时间）。
 * `predicate` 新增 `captureMode: 'backfill' | 'incremental'`（`backfillCompleted === false` 的运行产出为 backfill）。
 * `VerificationReport` 对 backfill 记录自动追加警告 `BACKFILLED_RECORD` 并输出 `evidenceAge`（见第 11 条）。该警告不降低 `overallGrade`，但 UI 须可见。
 * Diff 稳定性：GitHub `.diff` 输出的字节不保证长期不变。`predicate.pullRequest` 新增辅助指纹：

```json
"gitObjects": {
  "mergeCommitTreeSha": "<hex>",
  "mergeCommitParentShas": ["<hex>"]
}
```

 * Git 对象 ID 目前为 SHA-1，仅用于定位与交叉核对，不作为安全强度依据（安全性仍由三重哈希与签名承担）。可选追加 `patchId`（`git patch-id --stable` 结果），标注为"稳定性辅助指纹，非绝对不变"。
 * CLI 新增 `npx gitprint archive`：在本地（默认 `~/.gitprint/archive/<userId>/`）保存各记录对应的 `.diff` 并校验三重哈希，不上传任何内容。哈希不一致时提示"GitHub 输出可能已变化"，不判定凭证无效。

7. 策略表扩展：Collector 吊销与 web-flow 公钥环
 * `algorithm-policy.json` 的 `trustedCollectors` 改为条目化结构：

```json
"trustedCollectors": [
  {
    "workflowRefPrefix": "your-org/gitprint/.github/workflows/sync.yml@",
    "releases": [
      {
        "version": "v0.1.0",
        "commitSha": "<C_release 40 位 SHA>",
        "bundleCommitSha": "<C_bundle 40 位 SHA>",
        "status": "active",
        "untrustedFromBitcoinHeight": null
      }
    ]
  }
]
```

 * `status` 取值：`active` / `deprecated`（仍有效，报告追加警告）/ `revoked`。
 * 吊销语义（不同于算法日落）：collector 漏洞可能在被发现前已被利用。因此仅当记录存在已确认 OTS 锚定且 `bitcoinBlockHeight < untrustedFromBitcoinHeight` 时视为通过（并追加警告 `COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER`）；无确认锚定，或高度大于等于该值 → `collectorIntegrity.status = 'fail'`。`untrustedFromBitcoinHeight` 应设为漏洞可能被利用的最早区块高度，而非发现时的高度。
 * 命中 `workflowRefPrefix` 但 SHA 不在任何 release 条目中 → `fail`，原因 `unknown_collector`，报告提示"可能由更新版本签发，请更新验证器"。`workflowRefPrefix` 允许并存多个（仓库改名/迁移后保留旧前缀）。
 * 第九节第 4 条中关于 web-flow 密钥算法的举例，须以 `https://github.com/web-flow.gpg` 的实际内容为准【实施前核实】。固化时记录每把公钥的指纹、算法与获取日期，`signatures` 表据此增补，不预设算法。

8. 升级路径、供应链与公共设施负载
 * 用户升级：`init` 生成的 `uses:` 行必须保留 `# vX.Y.Z` 版本注释，以兼容 Dependabot（github-actions 生态）更新 SHA 固定引用。仅 `init --dependabot` 才生成 `.github/dependabot.yml`，默认不生成，避免主分支出现用户未请求的文件。`doctor` 在所用版本为 `deprecated` / `revoked` 时给出升级提示。
 * SHA 来源：CLI 发布时由 `release.yml` 将最新 `C_release` SHA 内嵌进 npm 包，`init` 不联网获取，并同时输出该 SHA 对应的 release 链接供人工比对。
 * 发布加固：`npm publish --provenance`；主仓启用 tag / branch ruleset（禁止强推与删除 tag）；维护者强制 2FA 或硬件密钥；release 提交要求签名。llms-install.md 中的命令固定为 `npx gitprint@<exact-version>`，文件头声明自身版本与 SHA-256，官网托管版本须与对应 tag 中的同名文件哈希一致。
 * 可复现构建：`dist/index.js` 须可由 `C_bundle` 对应源码经 lockfile 锁定的构建复现。`release.yml` 增加 `verify-reproducible` job（干净 Runner 重建并比对），不一致则发布失败，并为 dist 生成构建来源证明（SLSA provenance）。
 * Sigstore 公共实例负载：首次回溯可能产生数百次 Fulcio / 日志写入。collector 内置常量 `MAX_SIGN_PER_RUN`（建议值 150，M2 压测后确定，不对用户开放）、签发并发度 ≤ 4、遇 429 / 5xx 指数退避。超出部分由后续调度续传，与 10 分钟软超时断点续传合并，进度记录于 `backfillProgress`。

9. 命名与标识冻结（M2 开工前置 Gate）
 * 下列标识在产出首个正式签名后永久固化，无法通过"一键全局替换"更改：GitHub org 与仓库名（写入 Fulcio 证书的 `job_workflow_ref`）、`sync.yml` 路径、`predicateType` 与各 `schema` URI、`subject.name` 前缀、`gitprint-data` 分支名。
 * 因此文档开头"代号可一键全局替换"的说明仅适用于 M1，M2 起禁止。M2 前须完成：
   * 选定最终项目名，并检查 npm / GitHub / 域名冲突；
   * 创建正式 org 并锁定仓库名；
   * 确认 schema URI 所用域名可长期持有（URI 仅作标识、不要求可解析，但建议在固定地址托管对应 JSON Schema）。
 * M1 测试与夹具一律使用独立测试 org 与 `example` 命名空间，测试产物不进入任何白名单。
 * 未来如需改名，只能通过在 policy 中并存多个 `workflowRefPrefix` 来兼容旧记录。

10. 隐私、撤回与上游状态细分
 * `rawCommitPayload` 含 author / committer 姓名邮箱，squash 合并常带 `Co-authored-by` 他人信息。这些内容与上游公开 commit 一致，但上游删除后会在本账本中长期留存。处理：`init` 输出与文档须披露；`sync.yml` 新增输入 `include_origin_receipt`（默认 true，Zod 布尔白名单），为 false 时不保存收据，`originReceipt.status = 'absent'`（不影响凭证有效性）。
 * 撤回：用户可通过 `npx gitprint retract <recordId> --reason=<user_request|privacy|upstream_takedown>` 删除记录，同时写入 `ledger/tombstones/<node_id>.json`：

```json
{
  "schema": "https://gitprint.dev/tombstone/v0.1",
  "recordId": "PR_kwDOExample123",
  "retractedAt": "2026-12-18T02:00:00Z",
  "reason": "privacy",
  "previousLeafDigest": "<hex>"
}
```

 * collector 永不重新签发已有 tombstone 的 recordId。Git 历史仍保留旧记录，彻底抹除需用户自行重写孤儿分支历史（文档须说明）。tombstone 集合由 Ledger Head 的 `tombstonesSha256` 覆盖。
 * `upstreamStatus` 枚举扩展为 `'alive' | 'archived' | 'gone' | 'unknown'`，`latestObservation` 新增 `upstreamDetail`：`'ok' | 'archived' | 'private_or_deleted' | 'dmca_blocked' | 'api_error'`。仓库改名或转移（node ID 不变）仍为 `alive`，仅更新 `lastKnownRepoFullName`。`gone` 的展示文案统一为"公开不可访问"，不断言"已删除"。
 * 第九节第 5 条的写回判定补充：`upstreamStatus`、`upstreamDetail` 或 `lastKnownRepoFullName` 任一变化，即视为实质翻转。

11. VerificationReport 契约增量
 * 在第四节接口基础上新增 / 修改如下字段（未列出的字段保持不变）。Ledger 状态不参与 record 级 `overallGrade` 计算，单独展示。

```ts
export interface VerificationReport {
  ledger: {
    headStatus: 'consistent' | 'index_mismatch' | 'shrunk' | 'missing';
    headSeq: number | null;
    headAnchored: boolean;
  };
  evidenceAge: {
    captureMode: 'backfill' | 'incremental';
    capturedAt: string;
    anchoredAt: string | null;           // 即 bitcoinBlockTime
    prMergedAt: string;
    mergedToAnchorGapDays: number | null;
  };
  dimensions: {
    collectorIntegrity: {
      collectorStatus: 'active' | 'deprecated' | 'revoked' | 'unknown';
      reason: string | null;             // 如 'unknown_collector'
    };
    cryptographicSignature: {
      trustedTimeSource: 'rekor-v1-integrated-time' | 'rfc3161-tsa' | null;
      trustedTime: string | null;
      trustedRootDate: string;
      // rekorIntegratedTime 在 Rekor v2 条目下为 null
    };
  };
}
```

12. 验收标准（DoD）增补
 * M1 追加：
   * 夹具：Rekor v1 与 v2 两类真实 bundle 各至少一份，均验真通过；篡改 TSA 时间戳或移除全部时间来源 → fail。
   * RFC 6962 Merkle 测试向量：单叶、奇数叶、2^k 叶、非 2^k 叶；篡改审计路径被拒。
   * collector 吊销：锚定高度小于 / 大于等于 `untrustedFromBitcoinHeight`、无锚定，三种情形分别输出 pass+警告 / fail / fail；未知 SHA 输出 `unknown_collector`。
   * Ledger Head：篡改 index → `index_mismatch`；删除记录且无 tombstone → `shrunk`。
   * 与 Node 侧 `@sigstore/verify` 对拍：同一夹具语料下结论一致。
 * M2 追加：
   * 实测 60 天静默机制（第 4 条），按结果定稿 keepalive 方案。
   * ≥500 PR 的大账号首次回溯压测：限流退避、`MAX_SIGN_PER_RUN` 续传、公共 Sigstore 无持续 429。
   * 无新 PR 的测试账号连续运行 50 天（可用模拟时钟）：不误报 Stale，heartbeat 按 30 天触发。
   * 自建 Organization 自合入 PR 演练：记录中 `selfMerged = true`，卡片默认排除。
   * `verify-reproducible` job 通过；`init` 内嵌 SHA 与 release 一致。
 * M3 / M4 追加：
   * llms-install.md 哈希与 tag 一致，且命令固定版本。
   * 验证页展示 `ledger`、`evidenceAge`、`collectorStatus`，且 backfill 与 revoked-but-anchored 警告可见。	2	数据默认存在你自己的 GitHub 仓库里，和它要防的风险属于同一个故障域：账号被封，分支也一起没了。"离线可验"得靠用户自己备份过，所以备份/导出应该做成默认流程。

十一、v0.1-lite 范围声明与中立性原则（Addendum III）

> 修订优先级声明：本节优先于第一至十节中关于里程碑范围、验证端形态与统计口径的规定。与本节冲突的条款一律以本节为准；本节未提及的条款保持有效。

1. 产品定位收敛
 * 主需求：一张现代化、不依赖在线服务（不会 502）的个人主页贡献卡片，并为作者本人提供外部 PR 的统计视图。
 * 附带价值：贡献存证与离线复核。它是保护层，不是主传播叙事（与第九节第 6 条一致）。
 * 协议中立性（第一节第 4 条）的落实：协议层只记录可复核的客观事实，不做质量打分，也不做拒收式过滤。理由：规则一旦公开就会被针对性刷取，且协议层的主观判断无法被第三方复核。判断留给查看者。

2. 分层范围

| 层级 | 范围 | 状态 |
|---|---|---|
| P0 | 采集外部 MERGED PR；孤儿分支 `gitprint-data`；深浅双色静态 SVG；官方 Reusable Workflow（零 PAT，push 即时出图）；`init` CLI；stats-only 统计视图；心跳与失败不覆盖语义；upstream 存活巡检；升级与供应链加固（第十节第 8 条中除 `MAX_SIGN_PER_RUN` 外的部分） | lite 必做 |
| P1 | 单条记录的 in-toto Statement（三重哈希 + mergeCommitSha + 第十节第 2 条事实字段）；每次运行单次 Sigstore 签名的 Ledger Head；`leaves.json`；Node 侧 `verify` CLI；`archive`（本地留存 `.diff`）；`export`；`retract`；可复现构建 | lite 必做，P0 稳定后交付 |
| P2 | OpenTimestamps 锚定与自动升级；浏览器验证页（`apps/verifier`）与 WebCrypto 同构验证核；web-flow GPG 收据；每条记录独立 Bundle；算法日落与时间感知吊销；`extraSignatures`；`doctor` 的 OTS 检查项 | 冻结，列入 v0.2 路线 |

3. 事实记录与展示过滤分离
 * 采集层不做质量判断。收录范围仅由以下定义性条件决定：公开仓库、`isExternal === true`、`state === MERGED`（stats-only 条目见第 4 条）。`min_stars`、`top_repos`、黑名单仅作用于渲染层，不影响采集、`leaves.json` 与 Ledger Head。
 * 为让复核方判断，predicate 与 index 必须保留以下客观字段：`mergedBy`、`authorAssociation`、仓库 `createdAt`、`repoId`、`starsAtCapture`、`selfMerged`（定义见第十节第 2 条）。协议不依据这些字段拒收任何记录。
 * 过滤披露：`manifest.json` 新增 `displayFilters`，示例：

```json
"displayFilters": {
  "minStars": 100,
  "excludeSelfMerged": true,
  "blacklistedRepoIds": [123, 456],
  "shownCount": 31,
  "collectedCount": 48
}
```

 * 渲染器规则：只要任一过滤导致 `shownCount < collectedCount`，卡片角落必须以低噪小字标注生效中的过滤条件（如 "stars ≥ 100 · self-merged excluded"）。禁止在无标注的情况下展示被筛选后的数字。
 * 指标文案：继续统一使用 **External Merged PRs**（第九节第 6 条），不使用易引起歧义的 "Contributions"。

4. 统计视图（stats-only 条目）
 * 目的：让作者看到自己的合并率、合并耗时、语言与仓库分布。
 * `ledger/index.json` 每条新增 `state`（`MERGED` / `OPEN` / `CLOSED`）与 `attested`（布尔）。仅 `state === MERGED` 的条目 `attested = true` 且 `recordPath` 非空；`OPEN` 与 `CLOSED`（未合并）为 stats-only：不生成 record 文件、不进入 `leaves.json`、不被 Ledger Head 覆盖，`recordPath = null`。
 * 采集：增量查询对 stats-only 条目只取元数据，不拉 Diff、不签名。新增输入 `include_stats_only`（布尔白名单，默认 `true`）。
 * 写回降噪：stats-only 条目仅在 `state`、`additions`、`deletions` 或 `title` 发生变化时更新 index，否则不产生提交。
 * 口径（渲染器与未来验证页统一）：
   * 合并率 = MERGED ÷ (MERGED + CLOSED)，不含 OPEN；
   * 合并耗时 = `mergedAt − createdAt` 的中位数；
   * 以上指标均仅基于外部公开 PR，并在界面标注"未签名统计口径"（stats-only 部分不在证明范围内）。
 * 卡片默认只展示 MERGED 相关指标。合并率等 stats-only 派生指标仅在用户配置 `show_stats: true` 时展示，并附"含未签名数据"标记。

5. lite 签名模型（单次签名 Ledger Head）
 * 动机：每条记录各签一次会在首次回溯时产生数百次 Fulcio / Rekor 调用，且 Bundle 体积大。lite 改为每次产生 Commit 的运行只签一次。
 * 记录文件 `ledger/records/<node_id>.json`：沿用第三节 envelope，`schema` 与 `recordId` 等字段不变，并做如下调整：
   * 新增可选字段 `statement`（完整 in-toto Statement，未签名）；
   * `bundle` 改为可选；lite 下 `bundle = null`；
   * `bundle` 与 `statement` 至少存在其一；两者并存时，Bundle 的 DSSE payload 解码后必须与 `statement` 完全一致（供 P2 无损升级）。
 * `leafDigest = SHA-256(JCS(statement))`。
 * `ledger/leaves.json`：

```json
{
  "schema": "https://gitprint.dev/leaves/v0.1",
  "hashAlgorithm": "sha256",
  "leaves": [
    { "recordId": "PR_kwDOExample123", "leafDigest": "<hex>" }
  ]
}
```

 * 叶子按 `recordId` 字典序排列，Merkle 树形、叶子字节与域分离规则以第十节第 3 条与第 5 条为准。单条记录不内嵌 `merklePath`：避免新增记录导致全部历史记录文件被改写。`export` 在导出时现算审计路径。
 * `ledger/head.json`：Sigstore Bundle，Statement 为第十节第 5 条定义的 Ledger Head（含 `recordsMerkleRoot`、`manifestSha256`、`indexSha256`、`tombstonesSha256`、`prevHeadDigest`），lite 下不含 `temporalAnchors`。
 * 升级路径：P2 为同一 `statement` 额外签发独立 Bundle 并追加 OTS 锚定，不改变既有 `leafDigest`，既有 lite 记录与 Ledger Head 保持有效。
 * `MAX_SIGN_PER_RUN`（第十节第 8 条）在 lite 下不再需要，予以移除。回溯仍受 10 分钟软超时与断点续传约束。

6. 可用性与失败语义（"不会 502"的工程含义）
 * 所有对外产物均为静态文件，不依赖任何在线服务。
 * 原子更新：渲染产物先写入临时目录并校验为合法 SVG，成功后才与数据一并提交。任何一步失败，保留分支上上一版 `cards/*.svg` 与 `ledger/*` 不变，并在 Actions 日志输出明确错误。
 * 部分失败（如部分仓库 API 失败）：不得用不完整的数据覆盖卡片。本次运行以失败告终，下次调度重试。
 * 缓存说明：`raw.githubusercontent.com` 与 GitHub 图片代理存在分钟级缓存，卡片更新不是实时的。文档与 `init` 输出不得承诺"实时"。
 * 平台可用性不在本项目控制范围内（GitHub 自身故障、账号被封、仓库删除）。文档须如实说明，并引导用户使用 `archive` / `export` 做本地留存。
 * 新鲜度：沿用第十节第 4 条的心跳与 Stale 规则（45 天阈值，30 天心跳）。

7. 对既有条款的冻结与保留映射

| 条款 | lite 处理 |
|---|---|
| 第二节 `packages/protocol` 同构核 | 保留 `schema` / `canonicalize` / `hash` / `merkle`（纯 TS、无 Node 依赖）。`verify-sigstore`、`verify-ots`、`verify-gpg` 暂不建；`verify` 功能放在 `packages/cli`，使用官方 `@sigstore/verify` |
| 第二节 `apps/verifier` | 冻结（P2） |
| 第三节 `githubWebFlowReceipt` | 字段可选，lite 不采集（同时规避 `rawCommitPayload` 的隐私问题，第十节第 10 条的 `include_origin_receipt` 随 P2 启用） |
| 第三节 `temporalAnchors` / `proofs/` | lite 不产出，`proofs/` 目录不创建 |
| 第四节 OIDC 五项声明 | 保留，由 `verify` CLI 对 Ledger Head 的 Bundle 执行 |
| 第四节第 4 条算法日落 | 保留 `policy.ts` 的数据结构，lite 仅用 `status` 判定；`untrustedFromBitcoinHeight` 的时间感知吊销随 OTS 在 P2 启用。lite 下 `status = revoked` 的 collector 一律判定 `fail` |
| 第五节 OTS 状态机 | 冻结（P2） |
| 第十节第 1 条 | `certificate` 单证书格式与 Rekor v1/v2 时间来源的处理，交由官方库完成；`TrustedTimeSource` 抽象与 trust-root 归档在 P2 浏览器验证核启用时实现 |
| 第十节第 3 条 | OTS 内嵌部分冻结；RFC 6962 树形规则保留 |
| 第十节第 9 条（命名冻结） | 前置 Gate 调整为：**首个含签名功能的发布（P1）之前**。P0 阶段不产生签名，可继续使用占位名；一旦发布 P1，相关标识永久固化 |
| 第十一节（VerificationReport） | 契约不变。lite 下 `temporalAnchor.status` 固定为 `missing` 并附警告 `NO_TEMPORAL_ANCHOR`，`overallGrade` 上限为 `partial`（含义：已签名，未做比特币时间锚定）。Rekor 的日志时间仍体现在 `cryptographicSignature` 维度 |

8. lite 验收标准（DoD）
 * L1（P0）：
   * 在全新测试主页仓库中，人类与 AI Agent 各自按 `init` 流程配置，推送后 1 分钟内生成 `gitprint-data` 分支与双色 SVG，零 PAT、零 `main` 分支数据文件。
   * 断网、API 失败、部分失败三种情形下，旧版 SVG 保持不变。
   * 无新 PR 的账号连续运行（可用模拟时钟）50 天：不误报 Stale，30 天心跳按期触发。
   * 自建 Organization 自合入 PR 演练：记录中 `selfMerged = true`；启用 `excludeSelfMerged` 时卡片出现过滤标注，且 `shownCount` 与 `collectedCount` 正确。
   * 任一展示过滤生效时，渲染产物必含过滤标注（单测覆盖）。
 * L2（P1）：
   * 首次回溯 ≥ 500 个 PR：每次运行仅产生一次签名调用，`leaves.json` 与 Ledger Head 的 `recordsMerkleRoot` 一致。
   * `verify`：篡改任一记录 `statement`、`leaves.json` 或 `index.json` 均被检出；伪造 `job_workflow_sha`、冒充他人 `userId` 被拒绝。
   * `archive` 校验三重哈希；GitHub 输出变化导致哈希不一致时提示"输出可能已变化"，不判定凭证无效。
   * `export` 导出的单文件可在断网环境用 `verify` 通过。
   * 与第十节第 12 条一致：`verify-reproducible` 通过，`init` 内嵌 SHA 与 release 一致。
 * 完成 L1 即可对外发布 lite 版；L2 完成后再对外宣传存证能力。P2 各项按第一至十节原定义在 v0.2 实施。

## 十二、P1 自动存证与签名数据准入（Addendum IV）

> 本节补充第十一节。P1 是 lite 的正式交付项，P2 仍冻结。默认在已安装的工作流内完成采集、验真与签发；除升级到固定版本外，用户无需逐条确认、手动签名、配置 PAT 或新增 Secrets。

### 1. 哪些记录可以进入签名账本

- **首次签发：P0 是回溯线索，不是证据。** 官方采集器用原有记录 ID 加速定位，但只有本次通过 GitHub API 重新核实 PR 身份、作者不可变 ID、公开状态、外部仓库归属及合并状态，并由本次响应生成的 Statement，才可进入签名树。已不可访问、又没有旧签名证明的记录可保留为 `retained_unverified`，不得计入已存证数量。临时错误不当作不可访问；未完成的回溯不得标成全量完成。
- **后续增量：旧叶验签继承，新叶重新观测。** 先验前一版 Head 的 Sigstore Bundle、签发工作流与账号身份，再用实际 Statement 重算旧叶和整棵树，与签名根比对；不得只信 `leaves.json`。旧叶通过才可原样继承。新叶只能来自本次 GitHub API 观测。旧账本校验失败时停止发布，不得把当前分支重新签一遍来“修复”。
- **采集、展示、存证分别标注。** P0 合并记录只标“已采集”；P1 中通过准入并被当前签名 Head 覆盖的记录才标“已存证”。OPEN / CLOSED 统计单列，不进入证明索引或签名树；星数、黑名单等展示过滤不影响证据收录。

### 2. 默认自动运行与失败保护

- P1 工作流每次有有效更新时自动签发 **一个 Head**，先校验新 Head、记录、证明索引和静态卡片，再通过一次 Git 提交发布。无变化不写入，按既定周期打心跳。签名、校验或发布失败时保留上一版有效产物，不把失败窗口记为已完成。卡片显示**最后成功同步日期**，不承诺静态图会自行变为过期。
- 每次成功发布同时生成可下载的离线证据包，从卡片下方或 README 提供入口；首次安装明确提示另存到 GitHub 之外。默认不把数据传给外部存储，也不把“可下载”写成“已备份”。离线验证使用验证器独立信任的根与策略；结果表述为“该记录属于指定的已签快照”，不声称它是最新版或覆盖了全部贡献。

### 3. 验收

1. 升级前改动一条 P0 记录：升级后该内容只可能被 API 数据替换，或留在未验证区，不能原样进入签名树。
2. 改动已签 Statement 或叶子清单：下一次增量同步拒绝发布，上一版卡片仍可用。
3. 从干净的主页仓库安装一次后，不做任何手动签发，验证首次出图、后续自动更新，以及一份事先下载的证据包能在另一台断网电脑上通过核验。