import { DATA_BRANCH_NAME, PROTOCOL_VERSION } from '@gitreceipt/protocol';

export interface CollectorMetadata {
  readonly name: '@gitreceipt/collector';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly dataBranch: typeof DATA_BRANCH_NAME;
}

export const COLLECTOR_METADATA: CollectorMetadata = {
  name: '@gitreceipt/collector',
  protocolVersion: PROTOCOL_VERSION,
  dataBranch: DATA_BRANCH_NAME,
};

export * from './config.js';
export * from './github-client.js';
export * from './github-graphql.js';
export * from './diff-fetcher.js';
export * from './upstream-probe.js';
export * from './ots-manager.js';
export * from './receipt-fetcher.js';
export * from './signer.js';
export * from './git-orphan.js';
export * from './pipeline.js';
export * from './runner-main.js';
