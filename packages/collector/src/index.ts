import { DATA_BRANCH_NAME, PROTOCOL_VERSION } from '@gitprint/protocol';

export interface CollectorMetadata {
  readonly name: '@gitprint/collector';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly dataBranch: typeof DATA_BRANCH_NAME;
}

export const COLLECTOR_METADATA: CollectorMetadata = {
  name: '@gitprint/collector',
  protocolVersion: PROTOCOL_VERSION,
  dataBranch: DATA_BRANCH_NAME,
};
