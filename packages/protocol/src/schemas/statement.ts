import { z } from 'zod';

import {
  GITHUB_API_ORIGIN,
  IN_TOTO_STATEMENT_TYPE,
  LEGACY_SCHEMA_URIS,
  SCHEMA_URIS,
} from '../constants.js';

export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Expected 64-char lowercase SHA-256 hex');
export const Sha384HexSchema = z.string().regex(/^[0-9a-f]{96}$/, 'Expected 96-char lowercase SHA-384 hex');
export const GitCommitShaSchema = z
  .string()
  .regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, 'Expected 40-char (or 64-char) lowercase Git SHA');
export const IsoTimestampSchema = z.iso.datetime({ offset: true });

export const AuthorAssociationSchema = z.enum([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
  'CONTRIBUTOR',
  'FIRST_TIME_CONTRIBUTOR',
  'FIRST_TIMER',
  'MANNEQUIN',
  'NONE',
]);
export type AuthorAssociation = z.infer<typeof AuthorAssociationSchema>;

export const DiffStatusSchema = z.enum(['hashed', 'too_large', 'unavailable']);
export type DiffStatus = z.infer<typeof DiffStatusSchema>;

export const CaptureModeSchema = z.enum(['backfill', 'incremental']);
export type CaptureMode = z.infer<typeof CaptureModeSchema>;

export const UpstreamStatusSchema = z.enum(['alive', 'archived', 'gone', 'unknown']);
export type UpstreamStatus = z.infer<typeof UpstreamStatusSchema>;

export const UpstreamDetailSchema = z.enum([
  'ok',
  'archived',
  'private_or_deleted',
  'dmca_blocked',
  'api_error',
]);
export type UpstreamDetail = z.infer<typeof UpstreamDetailSchema>;

export const HashedPrDigestSchema = z
  .object({
    sha256: Sha256HexSchema,
    sha384: Sha384HexSchema,
    sha3_256: Sha256HexSchema,
  })
  .strict();

export const FallbackCommitDigestSchema = z
  .object({
    gitCommit: GitCommitShaSchema,
  })
  .strict();

/**
 * In-toto Statement v1 mandates a non-empty digest map on every subject.
 * - `diffStatus === 'hashed'`: heterogeneous triple hash (`sha256`, `sha384`, `sha3_256`).
 * - `diffStatus === 'too_large' | 'unavailable'`: standard in-toto `gitCommit` fallback.
 */
export const PrSubjectDigestSchema = z.union([
  HashedPrDigestSchema,
  FallbackCommitDigestSchema,
]);
export type PrSubjectDigest = z.infer<typeof PrSubjectDigestSchema>;

export const GitObjectsSchema = z
  .object({
    mergeCommitTreeSha: GitCommitShaSchema,
    mergeCommitParentShas: z.array(GitCommitShaSchema),
    patchId: z.string().regex(/^[0-9a-f]{40}$/).nullable().optional(),
  })
  .strict();

export const MergedByActorSchema = z
  .object({
    userId: z.number().int().positive().nullable(),
    loginAtCapture: z.string().min(1),
  })
  .strict();

export const WebFlowReceiptSchema = z
  .object({
    available: z.boolean(),
    commitSha: GitCommitShaSchema,
    rawCommitPayload: z.string(),
    gpgSignature: z.string(),
  })
  .strict();

export const GitHubPrPredicateSchema = z
  .object({
    capturedAt: IsoTimestampSchema,
    captureMode: CaptureModeSchema,
    collector: z
      .object({
        workflowRef: z.string().min(1),
        workflowSha: GitCommitShaSchema.nullable(),
        apiOrigin: z.literal(GITHUB_API_ORIGIN),
      })
      .strict(),
    contributor: z
      .object({
        platform: z.literal('github'),
        userId: z.number().int().positive(),
        loginAtCapture: z.string().min(1),
        accountType: z.literal('User'),
      })
      .strict(),
    repository: z
      .object({
        repoId: z.number().int().positive(),
        nodeId: z.string().min(1),
        fullNameAtCapture: z.string().min(1),
        ownerId: z.number().int().positive(),
        ownerType: z.enum(['User', 'Organization']),
        isExternal: z.boolean(),
        isFork: z.boolean(),
        createdAt: IsoTimestampSchema,
        starsAtCapture: z.number().int().min(0),
        primaryLanguage: z.string().min(1).nullable(),
        licenseSpdx: z.string().min(1).nullable(),
      })
      .strict(),
    pullRequest: z
      .object({
        nodeId: z.string().min(1),
        number: z.number().int().positive(),
        title: z.string(),
        state: z.literal('MERGED'),
        createdAt: IsoTimestampSchema,
        mergedAt: IsoTimestampSchema,
        closedAt: IsoTimestampSchema.nullable(),
        baseRefName: z.string().min(1),
        headCommitSha: GitCommitShaSchema,
        mergeCommitSha: GitCommitShaSchema.nullable(),
        gitObjects: GitObjectsSchema.nullable(),
        mergedBy: MergedByActorSchema.nullable(),
        authorAssociation: AuthorAssociationSchema,
        additions: z.number().int().min(0),
        deletions: z.number().int().min(0),
        changedFiles: z.number().int().min(0),
        diffStatus: DiffStatusSchema,
        diffSizeBytes: z.number().int().min(0).nullable(),
        githubWebFlowReceipt: WebFlowReceiptSchema.nullable().optional(),
      })
      .strict(),
    privateArchive: z.null(),
  })
  .strict();

export type GitHubPrPredicate = z.infer<typeof GitHubPrPredicateSchema>;

export const GitHubPrStatementSchema = z
  .object({
    _type: z.literal(IN_TOTO_STATEMENT_TYPE),
    subject: z
      .array(
        z
          .object({
            name: z.string().regex(/^github:pr:.+$/),
            digest: PrSubjectDigestSchema,
          })
          .strict(),
      )
      .length(1),
    predicateType: z.enum([
      SCHEMA_URIS.githubPrPredicate,
      LEGACY_SCHEMA_URIS.githubPrPredicate,
    ]),
    predicate: GitHubPrPredicateSchema,
  })
  .strict()
  .superRefine((statement, ctx) => {
    const subj = statement.subject[0];
    if (subj === undefined) {
      return;
    }
    const pr = statement.predicate.pullRequest;
    const expectedName = `github:pr:${pr.nodeId}`;
    if (subj.name !== expectedName) {
      ctx.addIssue({
        code: 'custom',
        message: `subject[0].name "${subj.name}" must match "${expectedName}"`,
        path: ['subject', 0, 'name'],
      });
    }
    const isTripleHash = 'sha256' in subj.digest;
    if (pr.diffStatus === 'hashed' && !isTripleHash) {
      ctx.addIssue({
        code: 'custom',
        message: 'diffStatus "hashed" requires triple-hash subject digest (sha256/sha384/sha3_256)',
        path: ['subject', 0, 'digest'],
      });
    }
    if (pr.diffStatus !== 'hashed' && isTripleHash) {
      ctx.addIssue({
        code: 'custom',
        message: `diffStatus "${pr.diffStatus}" must use fallback gitCommit digest`,
        path: ['subject', 0, 'digest'],
      });
    }
  });

export type GitHubPrStatement = z.infer<typeof GitHubPrStatementSchema>;

export const LedgerHeadPredicateSchema = z
  .object({
    headSeq: z.number().int().positive(),
    generatedAt: IsoTimestampSchema,
    contributorUserId: z.number().int().positive(),
    recordCount: z.number().int().min(0),
    recordsMerkleRoot: Sha256HexSchema,
    manifestSha256: Sha256HexSchema,
    indexSha256: Sha256HexSchema,
    tombstonesSha256: Sha256HexSchema,
    prevHeadDigest: Sha256HexSchema.nullable(),
  })
  .strict();

export type LedgerHeadPredicate = z.infer<typeof LedgerHeadPredicateSchema>;

export const LedgerHeadStatementSchema = z
  .object({
    _type: z.literal(IN_TOTO_STATEMENT_TYPE),
    subject: z
      .array(
        z
          .object({
            name: z.string().regex(/^gitreceipt:ledger:\d+$/),
            digest: z
              .object({
                sha256: Sha256HexSchema,
              })
              .strict(),
          })
          .strict(),
      )
      .length(1),
    predicateType: z.enum([
      SCHEMA_URIS.ledgerHeadPredicate,
      LEGACY_SCHEMA_URIS.ledgerHeadPredicate,
    ]),
    predicate: LedgerHeadPredicateSchema,
  })
  .strict()
  .superRefine((statement, ctx) => {
    const subj = statement.subject[0];
    if (subj === undefined) {
      return;
    }
    const expectedName = `gitreceipt:ledger:${statement.predicate.contributorUserId}`;
    if (subj.name !== expectedName) {
      ctx.addIssue({
        code: 'custom',
        message: `subject[0].name "${subj.name}" must match "${expectedName}"`,
        path: ['subject', 0, 'name'],
      });
    }
    if (subj.digest.sha256 !== statement.predicate.recordsMerkleRoot) {
      ctx.addIssue({
        code: 'custom',
        message: 'subject[0].digest.sha256 must equal predicate.recordsMerkleRoot',
        path: ['subject', 0, 'digest', 'sha256'],
      });
    }
  });

export type LedgerHeadStatement = z.infer<typeof LedgerHeadStatementSchema>;
