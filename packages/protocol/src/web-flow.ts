/**
 * Bundled GitHub `web-flow.gpg` public keyring constants and RFC 4880 v4
 * fingerprint / key-validity helpers (v0.2 D2).
 *
 * Live-fetched from https://github.com/web-flow.gpg and cryptographically verified
 * via RFC 4880 §12.2 v4 fingerprint calculation (zero Node deps).
 */

import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export interface WebFlowPublicKeyEntry {
  readonly id: 'rsa-4096-current' | 'rsa-2048-legacy';
  readonly algorithm: 'rsa-4096-pgp' | 'rsa-2048-pgp';
  readonly keyId: string;
  readonly fingerprint: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly status: 'active' | 'expired';
  readonly armoredPublicKey: string;
}

export const GITHUB_WEB_FLOW_CURRENT_FINGERPRINT =
  '968479A1AFF927E37D1A566BB5690EEEBB952194' as const;

export const GITHUB_WEB_FLOW_LEGACY_FINGERPRINT =
  '5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23' as const;

export const GITHUB_WEB_FLOW_LEGACY_EXPIRES_AT = '2024-01-16T20:00:00.000Z' as const;

const ARMORED_RSA_4096_CURRENT = `-----BEGIN PGP PUBLIC KEY BLOCK-----

mQINBGWmxXYBEACyN+4viFQM6QQoKr0A2W0rGdMobTJwOZso2QPpewbyBsuL3rNW
5OmHrWwXAhPKNqUIyOzdq8MoSxoTTuqLksoahixEL/X2nyhOBxR9GkYz/oI9R3nY
cLRaFQoSJoVfOt61opkLUzbWAehpbgT8EKln8JsENq0+0nDlWQi0h2Q9oGmqlgVz
skwmVZ8Leyv4Mg7hN6swyZ7moZfkkpD5+U7Z2XVurCzkSSfg4zb2lMRLJos2eCAc
749ECsX0t7OBftF+YqgjIXixXsm2RrUqvU47OkOtZeAhvAYenbC3pr9Fha5NxoBU
Ea+11MK9W6OcRhwvxVCUrMUR6FTSZyC//VpXTTtrRlOqpU5wGMbP3zpn9geqOXCl
8rF7+1gAPG/o+QFQTBsVEruwi4JWogiQuQyOwAIlFe/7dvaxWZGpv/yW2+L3guL7
xaHKFVGsayhlitQQ5Xa+P1iSgKSXDyReCbWotfqAempPySI25LHh3ScXI6NgdHSr
SBaFojwAfgxbPTEQ6adIsKHCQofrnLrNa3UOeGDGiOOK0aYV3jiEDGAouatkNf2q
85Eosj1f9laCqAH3YLJD7dcSne1iChK5qRTByMvIyeSD0NbNnVMFOGpXySyWtKb2
ldpu8AWBQJsJs9FmYBcWAGBA2pp+IxaCn6rBIHIsUVFRN8OVZKsEsBkWywARAQAB
tBtHaXRIdWIgPG5vcmVwbHlAZ2l0aHViLmNvbT6JAk4EEwEKADgWIQSWhHmhr/kn
430aVmu1aQ7uu5UhlAUCZabFdgIbAwULCQgHAgYVCgkICwIEFgIDAQIeAQIXgAAK
CRC1aQ7uu5UhlIMuEAClvVwC+Neoiq0AdixJZsagKHpx1QrMJWrtMRi4eXVTTaeX
+P1unhC/AmSO4Xxd3uRoejHvfWh4F0gitUJ8XKgiejnmuGcq7Dbt5OoO1JuXGlW2
BQ+MiGoYVw2B0sOhWDNrIBWOO/WL4LykcGnAtrRXwoS0Wx4MCydztXQY5lcnCWaW
8rvu7WmduoOikH4HI97rqN5896dc4iBKSx8LZf+46DRCCD/5SfACplBz4hs5zen8
TL8zd+zxjFrXbzota0jSDEGK9WGO4z55S2xScC6zv6v3Bj1OR8Bs5aodGtmamHZ7
sE9w0RJoCfNx+9cR/rE82SrOaBpVU7urLe4lg7zaaNhqDdNV8ymuXGmIJarDgrme
iB5bHS+dLFzLUkTgot4RFlPa9bFiJuJN6Tc9tMu5RJQ9l/zKmxDHIKWsAle5R65u
zEq04LugTQBdEorGxfQCsF2ga9ncKTDMiAThWTvZpOP3NJ/athZRmOBpG4B9iR6r
pRU8F/+MokG4fIMwnvtOhWQFiEzdTkJ7U5JAkPtTAmT3/mznwtPEU7DrFWSGAdqg
IMOlxNCBeGvjwLR0qGH7cB9qHDGNoDLkjaUFpu5tPv4/ivkQaHlHJxjT0ILM6jet
CAzKpKh48rm65tmrJX6KVpj0r2kKMscFf7s7XaPlCNCFds/YA+0puPbzJKWKfA==
=NRlX
-----END PGP PUBLIC KEY BLOCK-----`;

const ARMORED_RSA_2048_LEGACY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

xsBNBFmUaEEBCACzXTDt6ZnyaVtueZASBzgnAmK13q9Urgch+sKYeIhdymjuMQta
x15OklctmrZtqre5kwPUosG3/B2/ikuPYElcHgGPL4uL5Em6S5C/oozfkYzhwRrT
SQzvYjsE4I34To4UdE9KA97wrQjGoz2Bx72WDLyWwctD3DKQtYeHXswXXtXwKfjQ
7Fy4+Bf5IPh76dA8NJ6UtjjLIDlKqdxLW4atHe6xWFaJ+XdLUtsAroZcXBeWDCPa
buXCDscJcLJRKZVc62gOZXXtPfoHqvUPp3nuLA4YjH9bphbrMWMf810Wxz9JTd3v
yWgGqNY0zbBqeZoGv+TuExlRHT8ASGFS9SVDABEBAAHNNUdpdEh1YiAod2ViLWZs
b3cgY29tbWl0IHNpZ25pbmcpIDxub3JlcGx5QGdpdGh1Yi5jb20+wsBoBBMBCAAc
BQJZlGhBCRBK7hj4Ov3rIwIbAwUJDBJ3/wIZAQAA0O4IAJd0k8M+urETyMvTqNTj
/U6nbqyOdKE4V93uUj5G7sNTfno7wod/Qjj6Zv5KodvA93HmEdQqsmVq5YJ5KGiw
cmGCpd/GqJRPaYSY0hSUSBqYHiHLusCJkPBpQTBhcEMtfVCB2J6fVeoX2DV0K1xf
CGblrSVB0viAxUMnmL5C55RuvbYZsTu8szXhkvIR96CtWbJ8QGaEf1/KSpWz8ept
Y/omf3UPfvdOjnsxc8jVEqPNaR9xC6Q6t53rBa/XgMY6IYyesnyYnc5O6JuexUFa
VjykRFtAiYfDaMARpXOmgMm0lhoBRKb/uMUaN3CSYTmE4pZweJcUi7eWgmoQljX2
ut4=
=SvCx
-----END PGP PUBLIC KEY BLOCK-----`;

export const GITHUB_WEB_FLOW_COMBINED_ARMORED_KEYRING = `-----BEGIN PGP PUBLIC KEY BLOCK-----

xsBNBFmUaEEBCACzXTDt6ZnyaVtueZASBzgnAmK13q9Urgch+sKYeIhdymjuMQta
x15OklctmrZtqre5kwPUosG3/B2/ikuPYElcHgGPL4uL5Em6S5C/oozfkYzhwRrT
SQzvYjsE4I34To4UdE9KA97wrQjGoz2Bx72WDLyWwctD3DKQtYeHXswXXtXwKfjQ
7Fy4+Bf5IPh76dA8NJ6UtjjLIDlKqdxLW4atHe6xWFaJ+XdLUtsAroZcXBeWDCPa
buXCDscJcLJRKZVc62gOZXXtPfoHqvUPp3nuLA4YjH9bphbrMWMf810Wxz9JTd3v
yWgGqNY0zbBqeZoGv+TuExlRHT8ASGFS9SVDABEBAAHNNUdpdEh1YiAod2ViLWZs
b3cgY29tbWl0IHNpZ25pbmcpIDxub3JlcGx5QGdpdGh1Yi5jb20+wsBoBBMBCAAc
BQJZlGhBCRBK7hj4Ov3rIwIbAwUJDBJ3/wIZAQAA0O4IAJd0k8M+urETyMvTqNTj
/U6nbqyOdKE4V93uUj5G7sNTfno7wod/Qjj6Zv5KodvA93HmEdQqsmVq5YJ5KGiw
cmGCpd/GqJRPaYSY0hSUSBqYHiHLusCJkPBpQTBhcEMtfVCB2J6fVeoX2DV0K1xf
CGblrSVB0viAxUMnmL5C55RuvbYZsTu8szXhkvIR96CtWbJ8QGaEf1/KSpWz8ept
Y/omf3UPfvdOjnsxc8jVEqPNaR9xC6Q6t53rBa/XgMY6IYyesnyYnc5O6JuexUFa
VjykRFtAiYfDaMARpXOmgMm0lhoBRKb/uMUaN3CSYTmE4pZweJcUi7eWgmoQljX2
ut6ZAg0EZabFdgEQALI37i+IVAzpBCgqvQDZbSsZ0yhtMnA5myjZA+l7BvIGy4ve
s1bk6YetbBcCE8o2pQjI7N2rwyhLGhNO6ouSyhqGLEQv9fafKE4HFH0aRjP+gj1H
edhwtFoVChImhV863rWimQtTNtYB6GluBPwQqWfwmwQ2rT7ScOVZCLSHZD2gaaqW
BXOyTCZVnwt7K/gyDuE3qzDJnuahl+SSkPn5TtnZdW6sLORJJ+DjNvaUxEsmizZ4
IBzvj0QKxfS3s4F+0X5iqCMheLFeybZGtSq9Tjs6Q61l4CG8Bh6dsLemv0WFrk3G
gFQRr7XUwr1bo5xGHC/FUJSsxRHoVNJnIL/9WldNO2tGU6qlTnAYxs/fOmf2B6o5
cKXysXv7WAA8b+j5AVBMGxUSu7CLglaiCJC5DI7AAiUV7/t29rFZkam//Jbb4veC
4vvFocoVUaxrKGWK1BDldr4/WJKApJcPJF4Jtai1+oB6ak/JIjbkseHdJxcjo2B0
dKtIFoWiPAB+DFs9MRDpp0iwocJCh+ucus1rdQ54YMaI44rRphXeOIQMYCi5q2Q1
/arzkSiyPV/2VoKoAfdgskPt1xKd7WIKErmpFMHIy8jJ5IPQ1s2dUwU4alfJLJa0
pvaV2m7wBYFAmwmz0WZgFxYAYEDamn4jFoKfqsEgcixRUVE3w5VkqwSwGRbLABEB
AAG0G0dpdEh1YiA8bm9yZXBseUBnaXRodWIuY29tPokCTgQTAQoAOBYhBJaEeaGv
+SfjfRpWa7VpDu67lSGUBQJlpsV2AhsDBQsJCAcCBhUKCQgLAgQWAgMBAh4BAheA
AAoJELVpDu67lSGUgy4QAKW9XAL416iKrQB2LElmxqAoenHVCswlau0xGLh5dVNN
p5f4/W6eEL8CZI7hfF3e5Gh6Me99aHgXSCK1QnxcqCJ6Oea4ZyrsNu3k6g7Um5ca
VbYFD4yIahhXDYHSw6FYM2sgFY479YvgvKRwacC2tFfChLRbHgwLJ3O1dBjmVycJ
Zpbyu+7taZ26g6KQfgcj3uuo3nz3p1ziIEpLHwtl/7joNEIIP/lJ8AKmUHPiGznN
6fxMvzN37PGMWtdvOi1rSNIMQYr1YY7jPnlLbFJwLrO/q/cGPU5HwGzlqh0a2ZqY
dnuwT3DREmgJ83H71xH+sTzZKs5oGlVTu6st7iWDvNpo2GoN01XzKa5caYglqsOC
uZ6IHlsdL50sXMtSROCi3hEWU9r1sWIm4k3pNz20y7lElD2X/MqbEMcgpawCV7lH
rm7MSrTgu6BNAF0SisbF9AKwXaBr2dwpMMyIBOFZO9mk4/c0n9q2FlGY4GkbgH2J
HqulFTwX/4yiQbh8gzCe+06FZAWITN1OQntTkkCQ+1MCZPf+bOfC08RTsOsVZIYB
2qAgw6XE0IF4a+PAtHSoYftwH2ocMY2gMuSNpQWm7m0+/j+K+RBoeUcnGNPQgszq
N60IDMqkqHjyubrm2aslfopWmPSvaQoyxwV/uztdo+UI0IV2z9gD7Sm49vMkpYp8
=uMz0
-----END PGP PUBLIC KEY BLOCK-----`;

export const GITHUB_WEB_FLOW_KEYRING: readonly WebFlowPublicKeyEntry[] = [
  {
    id: 'rsa-4096-current',
    algorithm: 'rsa-4096-pgp',
    keyId: 'B5690EEEBB952194',
    fingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
    createdAt: '2024-01-16T18:05:42.000Z',
    expiresAt: null,
    status: 'active',
    armoredPublicKey: ARMORED_RSA_4096_CURRENT,
  },
  {
    id: 'rsa-2048-legacy',
    algorithm: 'rsa-2048-pgp',
    keyId: '4AEE18F83AFDEB23',
    fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
    createdAt: '2017-08-16T15:44:01.000Z',
    expiresAt: GITHUB_WEB_FLOW_LEGACY_EXPIRES_AT,
    status: 'expired',
    armoredPublicKey: ARMORED_RSA_2048_LEGACY,
  },
] as const;

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function computeCrc24(bytes: Uint8Array): number {
  let crc = 0xb704ce;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]! << 16;
    for (let bit = 0; bit < 8; bit += 1) {
      crc <<= 1;
      if ((crc & 0x1000000) !== 0) {
        crc ^= 0x1864cfb;
      }
    }
  }
  return crc & 0xffffff;
}

/**
 * Pure RFC 4880 §12.2 v4 OpenPGP public key fingerprint extraction from an
 * ASCII-armored public key block (verifies CRC-24 armor checksum; zero Node deps).
 */
export function extractArmoredOpenPgpV4Fingerprints(armoredKeyBlock: string): string[] {
  const lines = armoredKeyBlock.trim().split(/\r?\n/);
  const beginIdx = lines.findIndex((l) => l.trim() === '-----BEGIN PGP PUBLIC KEY BLOCK-----');
  const endIdx = lines.findIndex((l) => l.trim() === '-----END PGP PUBLIC KEY BLOCK-----');
  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) {
    throw new Error('Invalid ASCII-armored PGP public key block');
  }

  let bodyStart = beginIdx + 1;
  while (bodyStart < endIdx && lines[bodyStart]!.trim() !== '') {
    bodyStart += 1;
  }
  if (bodyStart >= endIdx) {
    throw new Error('Missing blank line after PGP armor header');
  }
  bodyStart += 1;

  const b64Parts: string[] = [];
  let expectedCrc24: number | null = null;
  for (let i = bodyStart; i < endIdx; i += 1) {
    const line = lines[i]!.trim();
    if (line.length === 0) {
      continue;
    }
    if (line.startsWith('=')) {
      const crcBytes = decodeBase64ToBytes(line.slice(1));
      if (crcBytes.length !== 3) {
        throw new Error('Invalid PGP armor CRC-24 length');
      }
      expectedCrc24 = (crcBytes[0]! << 16) | (crcBytes[1]! << 8) | crcBytes[2]!;
      break;
    }
    b64Parts.push(line);
  }

  const data = decodeBase64ToBytes(b64Parts.join(''));
  if (expectedCrc24 !== null && computeCrc24(data) !== expectedCrc24) {
    throw new Error('PGP armor CRC-24 checksum mismatch');
  }

  const fingerprints: string[] = [];
  let offset = 0;
  while (offset < data.length) {
    const header = data[offset++]!;
    if ((header & 0x80) === 0) {
      throw new Error('Invalid OpenPGP packet header byte');
    }
    const isNewFormat = (header & 0x40) !== 0;
    let tag: number;
    let bodyLen: number;

    if (isNewFormat) {
      tag = header & 0x3f;
      if (offset >= data.length) {
        throw new Error('Truncated OpenPGP new-format packet length');
      }
      const b1 = data[offset++]!;
      if (b1 < 192) {
        bodyLen = b1;
      } else if (b1 < 224) {
        if (offset >= data.length) {
          throw new Error('Truncated OpenPGP 2-byte packet length');
        }
        bodyLen = ((b1 - 192) << 8) + data[offset++]! + 192;
      } else if (b1 === 255) {
        if (offset + 4 > data.length) {
          throw new Error('Truncated OpenPGP 5-byte packet length');
        }
        const view = new DataView(data.buffer, data.byteOffset + offset, 4);
        bodyLen = view.getUint32(0, false);
        offset += 4;
      } else {
        throw new Error('Partial body length OpenPGP packets are not supported');
      }
    } else {
      tag = (header >> 2) & 0x0f;
      const lengthType = header & 0x03;
      if (lengthType === 0) {
        if (offset >= data.length) {
          throw new Error('Truncated OpenPGP old-format 1-byte length');
        }
        bodyLen = data[offset++]!;
      } else if (lengthType === 1) {
        if (offset + 2 > data.length) {
          throw new Error('Truncated OpenPGP old-format 2-byte length');
        }
        const view = new DataView(data.buffer, data.byteOffset + offset, 2);
        bodyLen = view.getUint16(0, false);
        offset += 2;
      } else if (lengthType === 2) {
        if (offset + 4 > data.length) {
          throw new Error('Truncated OpenPGP old-format 4-byte length');
        }
        const view = new DataView(data.buffer, data.byteOffset + offset, 4);
        bodyLen = view.getUint32(0, false);
        offset += 4;
      } else {
        throw new Error('Indeterminate-length OpenPGP packets are not supported');
      }
    }

    if (offset + bodyLen > data.length) {
      throw new Error('Truncated OpenPGP packet body');
    }
    const body = data.subarray(offset, offset + bodyLen);
    offset += bodyLen;

    // Tag 6 = Public-Key Packet; RFC 4880 §12.2 v4 fingerprint = SHA-1(0x99 || len16 || body)
    if (tag === 6) {
      if (body.length < 6 || body[0] !== 4) {
        throw new Error(`Unsupported OpenPGP public key version: ${String(body[0])}`);
      }
      if (body.length > 0xffff) {
        throw new Error('OpenPGP v4 public key packet exceeds 65535 bytes');
      }
      const preimage = new Uint8Array(3 + body.length);
      preimage[0] = 0x99;
      preimage[1] = (body.length >> 8) & 0xff;
      preimage[2] = body.length & 0xff;
      preimage.set(body, 3);
      fingerprints.push(bytesToHex(sha1(preimage)).toUpperCase());
    }
  }

  return fingerprints;
}

const STRICT_ISO_TIMESTAMP_WITH_TZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Determine whether a matched GitHub `web-flow` key was valid at `signedAtIso`.
 * The legacy RSA-2048 key (`5DE3E050...`) is valid ONLY for commits signed strictly
 * before `2024-01-16T20:00:00.000Z`. Requires an explicit ISO-8601 timezone (`Z` or `±HH:MM`).
 */
export function evaluateWebFlowKeyValidity(params: {
  readonly fingerprint: string;
  readonly signedAtIso: string;
}): {
  readonly valid: boolean;
  readonly entry: WebFlowPublicKeyEntry | null;
  readonly reason:
    | 'ok'
    | 'unknown_key'
    | 'signed_before_key_creation'
    | 'key_expired_before_signature'
    | 'invalid_timestamp';
} {
  const normalizedFp = params.fingerprint.trim().toUpperCase();
  const entry =
    GITHUB_WEB_FLOW_KEYRING.find((k) => k.fingerprint === normalizedFp) ?? null;

  if (entry === null) {
    return { valid: false, entry: null, reason: 'unknown_key' };
  }

  if (!STRICT_ISO_TIMESTAMP_WITH_TZ_REGEX.test(params.signedAtIso)) {
    return { valid: false, entry, reason: 'invalid_timestamp' };
  }

  const signedAtMs = Date.parse(params.signedAtIso);
  if (Number.isNaN(signedAtMs)) {
    return { valid: false, entry, reason: 'invalid_timestamp' };
  }

  const createdAtMs = Date.parse(entry.createdAt);
  if (signedAtMs < createdAtMs) {
    return { valid: false, entry, reason: 'signed_before_key_creation' };
  }

  if (entry.expiresAt !== null) {
    const expiresAtMs = Date.parse(entry.expiresAt);
    if (signedAtMs >= expiresAtMs) {
      return { valid: false, entry, reason: 'key_expired_before_signature' };
    }
  }

  return { valid: true, entry, reason: 'ok' };
}
