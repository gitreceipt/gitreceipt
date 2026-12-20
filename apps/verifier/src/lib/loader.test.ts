import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseUrlUserParam } from './format.js';
import { ArtifactLoadError, fetchGitHubSnapshot, parseArtifactJson } from './loader.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../../fixtures/conformance');

describe('artifact loader', () => {
  it('parses real conformance snapshot-bundle.json', () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'),
      'utf8',
    );
    const artifact = parseArtifactJson(raw, { sourceLabel: 'snapshot-bundle.json' });
    expect(artifact.kind).toBe('snapshot');
    if (artifact.kind === 'snapshot') {
      expect(artifact.raw.records.length).toBe(3);
    }
  });

  it('parses real conformance single-record export', () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'exports/PR_kwDOKMOiQ88AAAABX2a_DA.export.json'),
      'utf8',
    );
    const artifact = parseArtifactJson(raw, { sourceLabel: 'export.json' });
    expect(artifact.kind).toBe('single-record');
    if (artifact.kind === 'single-record') {
      expect(artifact.raw.record.recordId).toBe('PR_kwDOKMOiQ88AAAABX2a_DA');
    }
  });

  it('rejects invalid GitHub logins and 404 responses with clear errors', async () => {
    await expect(fetchGitHubSnapshot('-invalid-login')).rejects.toMatchObject({
      code: 'INVALID_LOGIN',
    });

    const mock404: typeof fetch = async () => new Response('Not Found', { status: 404 });
    await expect(fetchGitHubSnapshot('octocat', mock404)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('fetches snapshot-bundle.json and merges optional proofs/head-1.ots when present', async () => {
    const snapText = readFileSync(
      resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'),
      'utf8',
    );
    const otsBytes = readFileSync(resolve(CONFORMANCE_DIR, 'ots/sandbox-head-1-pending.ots'));

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/users/')) {
        return Response.json({ id: JSON.parse(snapText).manifest.contributor.userId });
      }
      if (url.endsWith('/ledger/snapshot-bundle.json')) {
        return new Response(snapText, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.endsWith('/proofs/head-1.ots')) {
        return new Response(otsBytes, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const loaded = await fetchGitHubSnapshot('MiohalationM', mockFetch);
    expect(loaded.kind).toBe('snapshot');
    if (loaded.kind === 'snapshot') {
      expect(loaded.login).toBe('MiohalationM');
      expect(loaded.raw.proofs?.heads).toHaveLength(1);
      expect(loaded.raw.proofs?.heads[0]?.headSeq).toBe(1);
      expect(loaded.raw.proofs?.heads[0]?.status).toBe('pending');
    }
  });

  it('rejects a different profile ID before fetching auxiliary files', async () => {
    const snap = readFileSync(resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8');
    const otherId = JSON.parse(snap).manifest.contributor.userId + 1;
    const fetchFn: typeof fetch = async url => String(url).includes('api.github.com/users/')
      ? Response.json({ id: otherId }) : new Response(snap);
    await expect(fetchGitHubSnapshot('other', fetchFn)).rejects.toThrow('identity mismatch');
  });

  it('degrades gracefully with ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT on HTTP 403 when login matches, but rejects mismatched logins', async () => {
    const snap = readFileSync(resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8');
    const fetchRateLimited: typeof fetch = async (url) => {
      if (String(url).includes('api.github.com/users/')) {
        return new Response('API rate limit exceeded', { status: 403 });
      }
      if (String(url).endsWith('snapshot-bundle.json')) {
        return new Response(snap, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const loaded = await fetchGitHubSnapshot('MiohalationM', fetchRateLimited);
    expect(loaded.kind).toBe('snapshot');
    if (loaded.kind === 'snapshot') {
      expect(loaded.loadWarnings).toEqual(['ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT']);
    }

    await expect(fetchGitHubSnapshot('renamed-account', fetchRateLimited)).rejects.toThrow(
      'Cannot confirm GitHub account',
    );
  });

  it('rejects non-GitReceipt JSON objects cleanly', () => {
    expect(() => parseArtifactJson('{"hello":"world"}', { sourceLabel: 'bad.json' })).toThrow(
      ArtifactLoadError,
    );
  });

  it('parses ?u=<login> deep-link query parameter cleanly', () => {
    expect(parseUrlUserParam('?u=torvalds')).toBe('torvalds');
    expect(parseUrlUserParam('?u=%40MiohalationM&other=1')).toBe('MiohalationM');
    expect(parseUrlUserParam('?u=   ')).toBeNull();
    expect(parseUrlUserParam('')).toBeNull();
  });
});
