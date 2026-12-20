import type { Locale } from './i18n.js';

export type WarningSeverity = 'error' | 'warn' | 'info';

export interface TranslatedWarning {
  readonly code: string;
  readonly severity: WarningSeverity;
  readonly title: string;
  readonly explanation: string;
}

interface WarningRule {
  readonly match: string | RegExp;
  readonly severity: WarningSeverity;
  readonly title: { readonly en: string; readonly 'zh-CN': string };
  readonly explain: (raw: string, locale: Locale) => string;
}

function extractDetail(raw: string): string {
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1).trim() : '';
}

const WARNING_RULES: readonly WarningRule[] = [
  {
    match: 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT',
    severity: 'warn',
    title: {
      en: 'GitHub API rate limit reached on this IP',
      'zh-CN': '当前 IP 触发 GitHub API 限流，未能在线核对账号 ID',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '本快照的 Sigstore 签名、Merkle 账本与提交回执均已按快照内声明的账号完成密码学验证，但当前出口 IP 触发了 GitHub 未登录 API（60 次/小时）限流，暂时无法在线二次核对当前账号的数字 ID（防改名抢注）。可稍后重试，或下载快照后离线核验。'
        : 'Cryptographic signature, Merkle ledger, and commit receipts were verified for the contributor recorded in this snapshot, but this IP hit GitHub’s unauthenticated API rate limit (60 req/hr) before re-confirming the current numeric account ID. Retry later or verify the downloaded snapshot locally.',
  },
  {
    match: 'NO_TEMPORAL_ANCHOR',
    severity: 'warn',
    title: {
      en: 'No Bitcoin timestamp anchor yet',
      'zh-CN': '尚未附带比特币时间戳锚定',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '本快照已通过 Sigstore 签名，但尚未附带已确认的 OpenTimestamps 比特币证明。在完成比特币锚定前，综合等级保持为「部分验证」。'
        : 'This snapshot is signed via Sigstore, but no OpenTimestamps Bitcoin proof is attached yet. Without a confirmed Bitcoin anchor, the overall grade remains Partial.',
  },
  {
    match: /^(ANCHOR_PENDING|OTS_PENDING)/,
    severity: 'warn',
    title: {
      en: 'Bitcoin anchor pending confirmation',
      'zh-CN': '比特币锚定正在等待出块确认',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '账本头摘要已提交至 OpenTimestamps 日历节点，正在等待打包进比特币主网区块。待证明升级确认前，综合等级保持为「部分验证」。'
        : 'The Ledger Head digest was submitted to OpenTimestamps calendars and is waiting for inclusion in a mined Bitcoin block. The grade stays Partial until upgraded and confirmed.',
  },
  {
    match: /^(ANCHOR_OFFLINE_POW_ONLY|OTS_CONFIRMED_OFFLINE)/,
    severity: 'warn',
    title: {
      en: 'Bitcoin anchor verified offline (PoW only)',
      'zh-CN': '比特币锚定仅完成离线 PoW 校验',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'OpenTimestamps 证明与 80 字节比特币区块头工作量证明（PoW）已在本地通过校验，但未联网与公网区块链浏览器交叉核对区块哈希。切换至在线校验即可联网确认。'
        : 'The OpenTimestamps proof and 80-byte Bitcoin block header Proof-of-Work passed locally, but the block hash was not cross-checked against public Bitcoin explorers. Switch to Online checks to corroborate across explorers.',
  },
  {
    match: /^(TEMPORAL_ANCHOR_INVALID|OTS_INVALID)/,
    severity: 'error',
    title: {
      en: 'Bitcoin anchor proof invalid',
      'zh-CN': '比特币锚定证明校验失败',
    },
    explain: (raw, locale) => {
      const detail = extractDetail(raw);
      if (locale === 'zh-CN') {
        return detail
          ? `附带的 OpenTimestamps 证明或比特币区块头未能通过密码学校验（${detail}）。`
          : '附带的 OpenTimestamps 证明或比特币区块头未能通过密码学校验。';
      }
      return detail
        ? `The attached OpenTimestamps proof or Bitcoin block header failed verification (${detail}).`
        : 'The attached OpenTimestamps proof or Bitcoin block header failed cryptographic verification.';
    },
  },
  {
    match: 'BACKFILLED_RECORD',
    severity: 'info',
    title: {
      en: 'Backfilled historical record',
      'zh-CN': '历史回填记录',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '该 PR 在安装 GitReceipt 之前已合并，是在历史回填期间采集的。Sigstore 时间戳证明采集器观测到该已合并 PR 的时间，而非最初合并时间。'
        : 'This PR was merged before GitReceipt was installed and captured during a historical backfill. The Sigstore timestamp proves when the collector observed the merged PR, not when it was originally merged.',
  },
  {
    match: 'COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER',
    severity: 'warn',
    title: {
      en: 'Collector later revoked, but snapshot anchored before revocation',
      'zh-CN': '采集器后续被吊销，但快照已在此前完成比特币锚定',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '签发本快照的采集器版本随后被安全策略吊销，但该快照确认的比特币区块高度严格早于吊销高度，因此保留历史有效性。'
        : 'The collector version that signed this snapshot was later revoked in policy, but its confirmed Bitcoin block height strictly precedes the revocation height.',
  },
  {
    match: /^COLLECTOR_DEPRECATED/,
    severity: 'warn',
    title: {
      en: 'Signed by a deprecated collector version',
      'zh-CN': '由已弃用的旧版采集器签发',
    },
    explain: (raw, locale) =>
      locale === 'zh-CN'
        ? `本快照由旧版采集器构建生成（${extractDetail(raw) || 'deprecated'}）。记录依然可验证，建议及时升级工作流版本。`
        : `This snapshot was produced by an older collector build (${extractDetail(raw) || 'deprecated'}). It remains verifiable, though updating the workflow is recommended.`,
  },
  {
    match: /^COLLECTOR_REVOKED/,
    severity: 'error',
    title: {
      en: 'Signed by a revoked collector version',
      'zh-CN': '由已吊销的采集器版本签发',
    },
    explain: (raw, locale) =>
      locale === 'zh-CN'
        ? `签发本快照的采集器版本已在内置安全策略中被吊销（${extractDetail(raw) || 'revoked'}），且缺少早于吊销高度的比特币确认锚定。`
        : `The collector version that signed this snapshot is revoked in the bundled security policy (${extractDetail(raw) || 'revoked'}) without an earlier confirmed Bitcoin anchor.`,
  },
  {
    match: /^ORIGIN_RECEIPT_INVALID/,
    severity: 'error',
    title: {
      en: 'GitHub web-flow commit receipt failed verification',
      'zh-CN': 'GitHub web-flow 提交回执校验失败',
    },
    explain: (raw, locale) =>
      locale === 'zh-CN'
        ? `附带的 GitHub GPG 提交回执未能绑定到对应合并提交 SHA 或 OpenPGP 验签未通过（${extractDetail(raw) || '签名不匹配'}）。`
        : `An attached GitHub GPG commit receipt did not bind to the merge commit SHA or failed OpenPGP verification (${extractDetail(raw) || 'signature mismatch'}).`,
  },
  {
    match: /^SIGSTORE_VERIFY_FAILED/,
    severity: 'error',
    title: {
      en: 'Sigstore cryptographic verification failed',
      'zh-CN': 'Sigstore 密码学验签失败',
    },
    explain: (raw, locale) =>
      locale === 'zh-CN'
        ? `Fulcio 证书链、DSSE 签名或透明日志证明未能通过内置 Sigstore 信任根校验（${extractDetail(raw) || '验证错误'}）。`
        : `The Fulcio certificate chain, DSSE signature, or transparency log proof did not validate against the bundled Sigstore trusted root (${extractDetail(raw) || 'verification error'}).`,
  },
  {
    match: /^TRUSTED_TIME_SKEW_EXCEEDED/,
    severity: 'error',
    title: {
      en: 'Signing time outside 30-minute trusted window',
      'zh-CN': '签名时间超出 30 分钟可信偏差窗口',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '账本头声明时间与 Rekor / TSA 可信签名时间相差超过 30 分钟。'
        : 'The snapshot head timestamp differs by more than 30 minutes from the Rekor/TSA trusted signing time.',
  },
  {
    match: 'TRUSTED_TIME_MISSING',
    severity: 'error',
    title: {
      en: 'No trusted signing timestamp in Sigstore bundle',
      'zh-CN': 'Sigstore 签名包缺少可信时间戳',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '签名包中既没有通过校验的 Rekor 集成时间，也没有有效的 RFC 3161 TSA 时间戳。'
        : 'Neither a verified Rekor integrated time nor an RFC 3161 TSA timestamp was present in the signature bundle.',
  },
  {
    match: /^OIDC_OWNER_ID_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Repository owner does not match contributor',
      'zh-CN': '仓库所有者与账本贡献者不一致',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'GitHub Actions OIDC 中的仓库所有者 ID 与账本头声明的贡献者用户 ID 不匹配。'
        : 'The GitHub Actions OIDC repository owner ID does not match the contributor user ID claimed inside the Ledger Head.',
  },
  {
    match: /^OIDC_RUNNER_ENV_UNTRUSTED/,
    severity: 'error',
    title: {
      en: 'Not signed on a GitHub-hosted runner',
      'zh-CN': '非 GitHub 官方托管运行器签发',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'Fulcio 证书记录的运行环境不是 github-hosted。为防止本地篡改，自托管运行器签名会被拒绝。'
        : 'The Fulcio certificate reports a runner environment other than github-hosted. Self-hosted runners are rejected to prevent local tampering.',
  },
  {
    match: /^OIDC_ISSUER_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Unexpected OIDC token issuer',
      'zh-CN': 'OIDC 令牌签发者不合法',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '签名证书并非由 GitHub Actions OIDC（https://token.actions.githubusercontent.com）签发。'
        : 'The signing certificate was not issued for GitHub Actions OIDC (https://token.actions.githubusercontent.com).',
  },
  {
    match: 'OIDC_BUILD_SIGNER_MISSING',
    severity: 'error',
    title: {
      en: 'Missing workflow identity in Fulcio certificate',
      'zh-CN': 'Fulcio 证书缺少工作流身份声明',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '签名证书缺少识别官方采集器所需的 GitHub Actions 工作流路径或提交 SHA 扩展字段。'
        : 'The signing certificate is missing the GitHub Actions workflow reference or commit SHA extension required to identify the official collector.',
  },
  {
    match: /^MERKLE_ROOT_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Merkle root does not match signed Ledger Head',
      'zh-CN': 'Merkle 根哈希与已签账本头不匹配',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '根据内置 PR 声明重新计算的 RFC 6962 Merkle 根与 head.json 签名承诺不一致，说明至少有一条记录被篡改或遗漏。'
        : 'Recomputing the RFC 6962 Merkle root from the included PR statements produced a different root than the one signed in head.json.',
  },
  {
    match: 'MERKLE_AUDIT_PATH_INVALID',
    severity: 'error',
    title: {
      en: 'Single-record Merkle inclusion proof failed',
      'zh-CN': '单条记录 Merkle 包含证明失败',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '单条导出包中的 Merkle 兄弟节点路径未能哈希归约到 head.json 中已签名的 recordsMerkleRoot。'
        : 'The bundled Merkle sibling hashes do not hash up to the recordsMerkleRoot signed in head.json.',
  },
  {
    match: /^MANIFEST_SHA256_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Manifest hash mismatch',
      'zh-CN': 'manifest.json 摘要不匹配',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'manifest.json 的规范化 SHA-256 摘要与已签账本头承诺值不一致。'
        : 'The canonical SHA-256 digest of manifest.json does not match the digest committed in the signed Ledger Head.',
  },
  {
    match: /^INDEX_SHA256_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Proof index hash mismatch',
      'zh-CN': 'index.json 摘要不匹配',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'index.json 的规范化 SHA-256 摘要与已签账本头承诺值不一致。'
        : 'The canonical SHA-256 digest of index.json does not match the digest committed in the signed Ledger Head.',
  },
  {
    match: /^TOMBSTONES_SHA256_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Tombstones hash mismatch',
      'zh-CN': '撤回墓碑摘要不匹配',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '已撤回记录墓碑列表的规范化 SHA-256 摘要与已签账本头承诺值不一致。'
        : 'The canonical SHA-256 digest of retracted record tombstones does not match the signed Ledger Head.',
  },
  {
    match: 'LEAVES_FILE_MISMATCH',
    severity: 'error',
    title: {
      en: 'Leaves list does not match PR statements',
      'zh-CN': 'leaves.json 与 PR 声明摘要不一致',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? 'leaves.json 中的叶节点条目与逐条从 PR 声明重算的摘要不符。'
        : 'The entries in leaves.json do not match the digests recomputed directly from each record statement.',
  },
  {
    match: /^RECORD_COUNT_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Record count mismatch',
      'zh-CN': '记录总数不匹配',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '快照包中包含的 PR 记录数量与已签账本头声明的 recordCount 不一致。'
        : 'The number of PR records in this bundle does not match the recordCount committed in the signed Ledger Head.',
  },
  {
    match: /^RECORD_CONTRIBUTOR_MISMATCH/,
    severity: 'error',
    title: {
      en: 'Record contributor does not match Ledger Head',
      'zh-CN': '记录贡献者与账本头不一致',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '一条或多条 PR 记录归属于不同的 GitHub 用户 ID，与账本头贡献者不符。'
        : 'One or more PR records belong to a different GitHub user ID than the ledger contributor.',
  },
  {
    match: /^DIFF_FALLBACK_COMMIT_DIGEST/,
    severity: 'info',
    title: {
      en: 'Diff hash used commit fallback',
      'zh-CN': 'Diff 哈希已回退为提交摘要',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '采集时 GitHub 未返回补丁 diff（通常因体积过大），采集器已改用合并提交元数据摘要作为替代承诺。'
        : 'GitHub did not serve a patch diff for this PR at capture time (often due to size), so the collector hashed the merge commit metadata instead.',
  },
  {
    match: /^(SYNTHETIC_SAMPLE_PREVIEW|MOCK_VERIFIER_ACTIVE)/,
    severity: 'info',
    title: {
      en: 'Synthetic showcase snapshot',
      'zh-CN': '当前为合成演示快照',
    },
    explain: (_raw, locale) =>
      locale === 'zh-CN'
        ? '账本摘要、RFC 6962 Merkle 路径、OTS 二进制解析与 Git 提交 SHA-1 绑定均由 @gitreceipt/protocol 实时计算，仅 Sigstore 与 OpenPGP 步骤为示例模拟。输入真实 GitHub 用户名或拖入本地 JSON 即可运行完整 @gitreceipt/verifier-web WebCrypto 校验。'
        : 'Ledger digests, RFC 6962 Merkle proofs, OTS binary parsing, and Git commit SHA-1 bindings ran live via @gitreceipt/protocol, while Sigstore and OpenPGP checks are simulated for this demo file. Load a GitHub handle or drop any real JSON bundle to run full WebCrypto verification via @gitreceipt/verifier-web.',
  },
];

export function translateWarning(rawCode: string, locale: Locale = 'en'): TranslatedWarning {
  for (const rule of WARNING_RULES) {
    const matched =
      typeof rule.match === 'string' ? rawCode === rule.match : rule.match.test(rawCode);
    if (matched) {
      return {
        code: rawCode,
        severity: rule.severity,
        title: rule.title[locale],
        explanation: rule.explain(rawCode, locale),
      };
    }
  }

  return {
    code: rawCode,
    severity: 'warn',
    title: rawCode.split(':')[0]?.replaceAll('_', ' ') ?? (locale === 'zh-CN' ? '校验诊断提示' : 'Verification notice'),
    explanation:
      locale === 'zh-CN'
        ? '验证器在检查快照时输出了此诊断码，请展开对应校验步骤查看精确密码学细节。'
        : 'The verifier emitted this diagnostic code while inspecting the snapshot. Review the step details for exact cryptographic values.',
  };
}

export function deduplicateWarnings(
  codes: readonly string[],
  locale: Locale = 'en',
): TranslatedWarning[] {
  const seen = new Set<string>();
  const result: TranslatedWarning[] = [];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    result.push(translateWarning(code, locale));
  }
  const order: Record<WarningSeverity, number> = { error: 0, warn: 1, info: 2 };
  return result.sort((a, b) => order[a.severity] - order[b.severity]);
}
