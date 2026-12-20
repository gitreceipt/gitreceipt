import type {
  LedgerHeadStatus,
  Manifest,
  OriginReceiptStatus,
  OverallGrade,
  ProofIndexEntry,
  RecordEnvelope,
  SingleRecordExport,
  SnapshotBundle,
  SnapshotVerificationReport,
  TemporalAnchorStatus,
  VerificationReport,
} from '@gitreceipt/protocol';

export type {
  LedgerHeadStatus,
  OriginReceiptStatus,
  OverallGrade,
  SingleRecordExport,
  SnapshotBundle,
  SnapshotVerificationReport,
  TemporalAnchorStatus,
  VerificationReport,
};

export type StepId =
  | 'collector'
  | 'sigstore'
  | 'ledger'
  | 'anchor'
  | 'receipts'
  | 'upstream';

export type StepState = 'queued' | 'running' | 'pass' | 'pending' | 'warn' | 'fail' | 'info';

export interface StepDetailRow {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly href?: string;
}

export interface VerificationStepUpdate {
  readonly id: StepId;
  readonly title: string;
  readonly state: StepState;
  readonly summary: string;
  readonly durationMs?: number;
  readonly details?: readonly StepDetailRow[];
  readonly repositoryCounts?: { readonly alive: number; readonly archived: number; readonly gone: number; readonly unknown: number };
}

export type LoadedArtifact =
  | {
      readonly kind: 'snapshot';
      readonly sourceLabel: string;
      readonly sourceUrl?: string;
      readonly login?: string;
      readonly isSample?: boolean;
      readonly loadWarnings?: readonly string[];
      readonly raw: SnapshotBundle;
    }
  | {
      readonly kind: 'single-record';
      readonly sourceLabel: string;
      readonly isSample?: boolean;
      readonly raw: SingleRecordExport;
    };

export interface RecordDisplayMeta {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly prNumber: number;
  readonly title: string;
  readonly mergedAt: string;
  readonly additions: number;
  readonly deletions: number;
  readonly starsAtCapture: number;
  readonly primaryLanguage: string | null;
  readonly authorAssociation: string;
  readonly selfMerged: boolean;
  readonly mergeCommitSha: string | null;
  readonly diffHashSha256: string | null;
  readonly diffHashSha384: string | null;
  readonly diffHashSha3_256: string | null;
  readonly upstreamDetail: string;
  readonly recordEnvelope: RecordEnvelope | null;
  readonly indexEntry: ProofIndexEntry | null;
}

export interface VerificationSessionResult {
  readonly artifact: LoadedArtifact;
  readonly engineMode: 'verifier-web' | 'mock-local';
  readonly report: SnapshotVerificationReport;
  readonly headAnchor?: VerificationReport['dimensions']['temporalAnchor'];
  readonly trustedTime?: string | null;
  readonly headDigest: string | null;
  readonly recordsMerkleRoot: string | null;
  readonly contributorLogin: string;
  readonly contributorUserId: number | null;
  readonly manifest: Manifest | null;
  readonly recordMetaById: Readonly<Record<string, RecordDisplayMeta>>;
  readonly steps: readonly VerificationStepUpdate[];
}

export interface WorkerRequest {
  readonly id: number;
  readonly artifact: LoadedArtifact;
  readonly offline: boolean;
}

export type WorkerResponse =
  | {
      readonly id: number;
      readonly type: 'step';
      readonly step: VerificationStepUpdate;
    }
  | {
      readonly id: number;
      readonly type: 'done';
      readonly result: VerificationSessionResult;
    }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly message: string;
    };
