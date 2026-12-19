import { concatBytes, constantTimeEqual, sha256 } from '../bytes.js';
import { ASN1Node } from './asn1.js';
import {
  ECDSA_SIGNATURE_ALGOS,
  OID_ED25519,
  OID_RSASSA_PSS,
  parseSpkiPublicKey,
  RSA_SIGNATURE_ALGOS,
  verifySignatureWebCrypto,
  type HashAlgorithmName,
  type ParsedPublicKeyInfo,
} from './webcrypto.js';

export const EXTENSION_OID_SUBJECT_KEY_ID = '2.5.29.14';
export const EXTENSION_OID_KEY_USAGE = '2.5.29.15';
export const EXTENSION_OID_SUBJECT_ALT_NAME = '2.5.29.17';
export const EXTENSION_OID_BASIC_CONSTRAINTS = '2.5.29.19';
export const EXTENSION_OID_AUTHORITY_KEY_ID = '2.5.29.35';
export const EXTENSION_OID_EXTENDED_KEY_USAGE = '2.5.29.37';
export const EXTENSION_OID_SCT = '1.3.6.1.4.1.11129.2.4.2';

export const EKU_OID_CODE_SIGNING = '1.3.6.1.5.5.7.3.3';
export const EKU_OID_TIMESTAMPING = '1.3.6.1.5.5.7.3.8';
export const EKU_OID_ANY = '2.5.29.37.0';

const SUPPORTED_CRITICAL_EXTENSIONS = new Set<string>([
  EXTENSION_OID_SUBJECT_KEY_ID,
  EXTENSION_OID_KEY_USAGE,
  EXTENSION_OID_SUBJECT_ALT_NAME,
  EXTENSION_OID_BASIC_CONSTRAINTS,
  EXTENSION_OID_EXTENDED_KEY_USAGE,
  EXTENSION_OID_SCT,
]);

export interface ParsedExtension {
  readonly oid: string;
  readonly critical: boolean;
  readonly rawValue: Uint8Array;
  readonly node: ASN1Node;
}

export interface ParsedSct {
  readonly version: number;
  readonly logId: Uint8Array;
  readonly timestampBytes: Uint8Array;
  readonly datetime: Date;
  readonly extensions: Uint8Array;
  readonly hashAlgorithm: HashAlgorithmName;
  readonly signatureAlgorithm: number;
  readonly signature: Uint8Array;
}

export interface WebCertAuthority {
  readonly uri: string;
  readonly certChain: readonly WebX509Certificate[];
  readonly validFor: { readonly start: Date; readonly end: Date };
}

export interface WebTLogAuthority {
  readonly baseUrl: string;
  readonly logId: Uint8Array;
  readonly publicKey: ParsedPublicKeyInfo;
  readonly validFor: { readonly start: Date; readonly end: Date };
}

export class WebX509Certificate {
  readonly root: ASN1Node;
  readonly rawDer: Uint8Array;
  readonly parsedPublicKey: ParsedPublicKeyInfo;

  private constructor(root: ASN1Node, rawDer: Uint8Array) {
    this.root = root;
    this.rawDer = rawDer;

    if (!root.tag.isSequence() || root.subs.length !== 3) {
      throw new Error('Invalid X.509 certificate: expected outer SEQUENCE of 3 elements');
    }
    const tbs = root.subs[0]!;
    if (!tbs.tag.isSequence() || tbs.subs.length < 7) {
      throw new Error('Invalid X.509 certificate: malformed TBSCertificate');
    }
    if (!root.subs[1]!.tag.isSequence() || !root.subs[2]!.tag.isBitString()) {
      throw new Error('Invalid X.509 certificate: malformed signatureAlgorithm or signatureValue');
    }
    this.parsedPublicKey = parseSpkiPublicKey(this.publicKeyDer);
  }

  static parse(der: Uint8Array): WebX509Certificate {
    const copy = new Uint8Array(der.length);
    copy.set(der);
    const root = ASN1Node.parseDER(copy);
    return new WebX509Certificate(root, copy);
  }

  get tbsCertificateNode(): ASN1Node {
    return this.root.subs[0]!;
  }

  private get hasExplicitVersion(): boolean {
    return this.tbsCertificateNode.subs[0]!.tag.isContextSpecific(0);
  }

  private tbsField(v3Index: number): ASN1Node {
    const offset = this.hasExplicitVersion ? v3Index : v3Index - 1;
    const node = this.tbsCertificateNode.subs[offset];
    if (node === undefined) {
      throw new Error(`Missing X.509 TBSCertificate field at index ${v3Index}`);
    }
    return node;
  }

  get serialNumber(): Uint8Array {
    return this.tbsField(1).value;
  }

  get issuer(): Uint8Array {
    return this.tbsField(3).value;
  }

  get notBefore(): Date {
    const validity = this.tbsField(4);
    if (!validity.tag.isSequence() || validity.subs.length !== 2) {
      throw new Error('Invalid X.509 Validity sequence');
    }
    return validity.subs[0]!.toDate();
  }

  get notAfter(): Date {
    const validity = this.tbsField(4);
    if (!validity.tag.isSequence() || validity.subs.length !== 2) {
      throw new Error('Invalid X.509 Validity sequence');
    }
    return validity.subs[1]!.toDate();
  }

  get subject(): Uint8Array {
    return this.tbsField(5).value;
  }

  get publicKeyDer(): Uint8Array {
    return this.tbsField(6).toDER();
  }

  get signatureAlgorithmOid(): string | undefined {
    return this.root.subs[1]!.subs[0]?.toOID();
  }

  get signatureHashAlgorithm(): HashAlgorithmName | undefined {
    const oid = this.signatureAlgorithmOid;
    if (oid === undefined) {
      return undefined;
    }
    return RSA_SIGNATURE_ALGOS[oid] ?? ECDSA_SIGNATURE_ALGOS[oid];
  }

  get signatureValue(): Uint8Array {
    return this.root.subs[2]!.toBitStringBytes();
  }

  private get extensionsContainer(): ASN1Node | undefined {
    return this.tbsCertificateNode.subs.find((sub) => sub.tag.isContextSpecific(3));
  }

  get rawExtensionNodes(): ASN1Node[] {
    const container = this.extensionsContainer;
    if (container === undefined) {
      return [];
    }
    const extSeq = container.subs[0];
    if (extSeq === undefined || !extSeq.tag.isSequence()) {
      throw new Error('Invalid X.509 extensions sequence');
    }
    return extSeq.subs;
  }

  get extensions(): ParsedExtension[] {
    return this.rawExtensionNodes.map((extNode) => {
      if (
        !extNode.tag.isSequence() ||
        (extNode.subs.length !== 2 && extNode.subs.length !== 3) ||
        !extNode.subs[0]!.tag.isOID() ||
        !extNode.subs[extNode.subs.length - 1]!.tag.isOctetString()
      ) {
        throw new Error('Invalid X.509 extension structure');
      }
      const oid = extNode.subs[0]!.toOID();
      const critical = extNode.subs.length === 3 ? extNode.subs[1]!.toBoolean() : false;
      const rawValue = extNode.subs[extNode.subs.length - 1]!.value;
      return { oid, critical, rawValue, node: extNode };
    });
  }

  findExtension(oid: string): ParsedExtension | undefined {
    return this.extensions.find((ext) => ext.oid === oid);
  }

  get keyUsageBits(): number[] | undefined {
    const ext = this.findExtension(EXTENSION_OID_KEY_USAGE);
    if (ext === undefined) {
      return undefined;
    }
    return ASN1Node.parseDER(ext.rawValue).toBitString();
  }

  get basicConstraints(): { readonly isCA: boolean; readonly pathLenConstraint?: bigint } | undefined {
    const ext = this.findExtension(EXTENSION_OID_BASIC_CONSTRAINTS);
    if (ext === undefined) {
      return undefined;
    }
    const seq = ASN1Node.parseDER(ext.rawValue);
    if (!seq.tag.isSequence()) {
      throw new Error('Invalid BasicConstraints extension');
    }
    const isCA = seq.subs[0]?.tag.isBoolean() ? seq.subs[0].toBoolean() : false;
    const pathLenNode = seq.subs.find((sub) => sub.tag.isInteger());
    const pathLenConstraint = pathLenNode?.toInteger();
    return pathLenConstraint !== undefined ? { isCA, pathLenConstraint } : { isCA };
  }

  get isCA(): boolean {
    const ca = this.basicConstraints?.isCA ?? false;
    const ku = this.keyUsageBits;
    if (ku !== undefined) {
      return ca && ku[5] === 1; // keyCertSign
    }
    return ca;
  }

  get subjectKeyIdentifier(): Uint8Array | undefined {
    const ext = this.findExtension(EXTENSION_OID_SUBJECT_KEY_ID);
    if (ext === undefined) {
      return undefined;
    }
    const inner = ASN1Node.parseDER(ext.rawValue);
    if (!inner.tag.isOctetString()) {
      throw new Error('Invalid SubjectKeyIdentifier extension');
    }
    return inner.value;
  }

  get authorityKeyIdentifier(): Uint8Array | undefined {
    const ext = this.findExtension(EXTENSION_OID_AUTHORITY_KEY_ID);
    if (ext === undefined) {
      return undefined;
    }
    const seq = ASN1Node.parseDER(ext.rawValue);
    if (!seq.tag.isSequence()) {
      throw new Error('Invalid AuthorityKeyIdentifier extension');
    }
    return seq.subs.find((el) => el.tag.isContextSpecific(0))?.value;
  }

  get subjectAltName(): string | null {
    const ext = this.findExtension(EXTENSION_OID_SUBJECT_ALT_NAME);
    if (ext === undefined) {
      return null;
    }
    const seq = ASN1Node.parseDER(ext.rawValue);
    if (!seq.tag.isSequence()) {
      throw new Error('Invalid SubjectAlternativeName extension');
    }
    const uri = seq.subs.find((gn) => gn.tag.isContextSpecific(6));
    if (uri !== undefined) {
      return uri.toAsciiString();
    }
    const email = seq.subs.find((gn) => gn.tag.isContextSpecific(1));
    if (email !== undefined) {
      return email.toAsciiString();
    }
    return null;
  }

  validForDate(date: Date): boolean {
    const ms = date.getTime();
    return this.notBefore.getTime() <= ms && ms <= this.notAfter.getTime();
  }

  equals(other: WebX509Certificate): boolean {
    return constantTimeEqual(this.rawDer, other.rawDer);
  }

  async verify(issuer?: WebX509Certificate): Promise<boolean> {
    // RFC 5280 §4.1.1.2 / §4.1.2.3: outer signatureAlgorithm MUST match inner TBSCertificate.signature
    const outerAlgDer = this.root.subs[1]!.toDER();
    const innerAlgDer = this.tbsField(2).toDER();
    if (!constantTimeEqual(outerAlgDer, innerAlgDer)) {
      return false;
    }

    const verifierKey = issuer ? issuer.parsedPublicKey : this.parsedPublicKey;
    const sigAlgOid = this.signatureAlgorithmOid;
    if (sigAlgOid === undefined) {
      return false;
    }

    let hashAlgorithm: HashAlgorithmName | undefined;
    if (verifierKey.kind === 'ec') {
      hashAlgorithm = ECDSA_SIGNATURE_ALGOS[sigAlgOid];
      if (hashAlgorithm === undefined) {
        return false;
      }
    } else if (verifierKey.kind === 'ed25519') {
      if (sigAlgOid !== OID_ED25519) {
        return false;
      }
    } else {
      // RSA
      if (sigAlgOid === OID_RSASSA_PSS) {
        hashAlgorithm = 'sha256';
      } else {
        hashAlgorithm = RSA_SIGNATURE_ALGOS[sigAlgOid];
        if (hashAlgorithm === undefined) {
          return false;
        }
      }
    }

    return verifySignatureWebCrypto({
      data: this.tbsCertificateNode.toDER(),
      publicKey: verifierKey,
      signature: this.signatureValue,
      ...(hashAlgorithm !== undefined ? { hashAlgorithm } : {}),
    });
  }

  /**
   * Clone this certificate, strip the CT SCT extension (`1.3.6.1.4.1.11129.2.4.2`),
   * and return the extracted SCTs alongside the re-encoded PreCert TBS DER bytes.
   */
  extractSctsAndPreCertTbs(): { readonly scts: ParsedSct[]; readonly preCertTbsDer: Uint8Array } | null {
    const clone = WebX509Certificate.parse(this.rawDer);
    const extNodes = clone.rawExtensionNodes;
    let sctOctetBytes: Uint8Array | null = null;

    for (let i = 0; i < extNodes.length; i += 1) {
      const node = extNodes[i]!;
      if (node.subs[0]?.toOID() === EXTENSION_OID_SCT) {
        const valueOctet = node.subs[node.subs.length - 1];
        if (valueOctet === undefined || !valueOctet.tag.isOctetString()) {
          throw new Error('Invalid CT SCT extension');
        }
        sctOctetBytes = valueOctet.value;
        extNodes.splice(i, 1);
        break;
      }
    }

    if (sctOctetBytes === null) {
      return null;
    }

    const scts = parseSctExtensionValue(sctOctetBytes);
    const preCertTbsDer = clone.tbsCertificateNode.reencodeDER();
    return { scts, preCertTbsDer };
  }
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) {
    throw new Error('Unexpected EOF reading uint16');
  }
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function parseSctHashAlgo(code: number): HashAlgorithmName {
  switch (code) {
    case 4:
      return 'sha256';
    case 5:
      return 'sha384';
    case 6:
      return 'sha512';
    default:
      throw new Error(`Unsupported SCT hash algorithm code: ${code}`);
  }
}

function parseSingleSct(bytes: Uint8Array): ParsedSct {
  let pos = 0;
  if (bytes.length < 43) {
    throw new Error('Truncated SCT structure');
  }
  const version = bytes[pos]!;
  if (version !== 0) {
    throw new Error(`Unsupported SCT version: ${version}`);
  }
  pos += 1;
  const logId = bytes.subarray(pos, pos + 32);
  pos += 32;
  const timestampBytes = bytes.subarray(pos, pos + 8);
  pos += 8;

  let tsBig = 0n;
  for (let i = 0; i < 8; i += 1) {
    tsBig = (tsBig << 8n) | BigInt(timestampBytes[i]!);
  }
  const datetime = new Date(Number(tsBig));
  if (Number.isNaN(datetime.getTime())) {
    throw new Error('Invalid SCT timestamp');
  }

  const extLen = readUint16BE(bytes, pos);
  pos += 2;
  if (pos + extLen + 4 > bytes.length) {
    throw new Error('Truncated SCT extensions');
  }
  const extensions = bytes.subarray(pos, pos + extLen);
  pos += extLen;

  const hashAlgorithm = parseSctHashAlgo(bytes[pos]!);
  pos += 1;
  const signatureAlgorithm = bytes[pos]!;
  pos += 1;

  const sigLen = readUint16BE(bytes, pos);
  pos += 2;
  if (pos + sigLen !== bytes.length) {
    throw new Error('SCT buffer length mismatch');
  }
  const signature = bytes.subarray(pos, pos + sigLen);

  return {
    version,
    logId,
    timestampBytes,
    datetime,
    extensions,
    hashAlgorithm,
    signatureAlgorithm,
    signature,
  };
}

function parseSctExtensionValue(extnValue: Uint8Array): ParsedSct[] {
  // The extension value contains a DER OCTET STRING wrapping the TLS SignedCertificateTimestampList
  const innerOctet = ASN1Node.parseDER(extnValue);
  if (!innerOctet.tag.isOctetString()) {
    throw new Error('Invalid SCT extension inner OCTET STRING');
  }
  const buf = innerOctet.value;
  if (buf.length < 2) {
    throw new Error('Truncated SCT list');
  }
  const listLen = readUint16BE(buf, 0);
  const end = 2 + listLen;
  if (end !== buf.length) {
    throw new Error('SCT list length does not match actual buffer length');
  }

  let pos = 2;
  const scts: ParsedSct[] = [];
  while (pos < end) {
    const sctLen = readUint16BE(buf, pos);
    pos += 2;
    if (pos + sctLen > end) {
      throw new Error('Truncated SCT entry inside SCT list');
    }
    scts.push(parseSingleSct(buf.subarray(pos, pos + sctLen)));
    pos += sctLen;
  }
  return scts;
}

export function verifySigningCertificateProfile(leaf: WebX509Certificate): void {
  const ku = leaf.keyUsageBits;
  if (ku === undefined || ku[0] !== 1) {
    throw new Error('signing certificate is missing digitalSignature key usage');
  }
  const ekuExt = leaf.findExtension(EXTENSION_OID_EXTENDED_KEY_USAGE);
  if (ekuExt === undefined) {
    throw new Error('signing certificate is missing codeSigning extended key usage');
  }
  const ekuSeq = ASN1Node.parseDER(ekuExt.rawValue);
  if (!ekuSeq.tag.isSequence()) {
    throw new Error('invalid extended key usage');
  }
  const oids = ekuSeq.subs.map((sub) => sub.toOID());
  if (!oids.includes(EKU_OID_CODE_SIGNING)) {
    throw new Error('signing certificate is missing codeSigning extended key usage');
  }
}

export function filterCertAuthorities(
  authorities: readonly WebCertAuthority[],
  timestamp: Date,
): WebCertAuthority[] {
  const ms = timestamp.getTime();
  return authorities.filter(
    (ca) => ca.validFor.start.getTime() <= ms && ms <= ca.validFor.end.getTime(),
  );
}

export function filterTLogAuthorities(
  authorities: readonly WebTLogAuthority[],
  criteria: { readonly logId?: Uint8Array; readonly targetDate: Date },
): WebTLogAuthority[] {
  const ms = criteria.targetDate.getTime();
  return authorities.filter((tlog) => {
    if (criteria.logId !== undefined && !constantTimeEqual(tlog.logId, criteria.logId)) {
      return false;
    }
    return tlog.validFor.start.getTime() <= ms && ms <= tlog.validFor.end.getTime();
  });
}

function dedupeCerts(certs: readonly WebX509Certificate[]): WebX509Certificate[] {
  const out: WebX509Certificate[] = [];
  for (const cert of certs) {
    if (!out.some((existing) => existing.equals(cert))) {
      out.push(cert);
    }
  }
  return out;
}

async function findValidIssuers(
  cert: WebX509Certificate,
  localCerts: readonly WebX509Certificate[],
): Promise<WebX509Certificate[]> {
  // Self-signed check
  if (constantTimeEqual(cert.subject, cert.issuer)) {
    if (await cert.verify()) {
      return [cert];
    }
  }

  const aki = cert.authorityKeyIdentifier;
  const candidates: WebX509Certificate[] = [];
  for (const possible of localCerts) {
    if (aki !== undefined) {
      const ski = possible.subjectKeyIdentifier;
      if (ski !== undefined) {
        if (constantTimeEqual(ski, aki)) {
          candidates.push(possible);
        }
        continue;
      }
    }
    if (constantTimeEqual(possible.subject, cert.issuer)) {
      candidates.push(possible);
    }
  }

  const verified: WebX509Certificate[] = [];
  for (const candidate of candidates) {
    try {
      if (await cert.verify(candidate)) {
        verified.push(candidate);
      }
    } catch {
      // Ignore candidate that fails signature verification
    }
  }
  return verified;
}

async function buildPaths(
  cert: WebX509Certificate,
  localCerts: readonly WebX509Certificate[],
  visited: Set<WebX509Certificate>,
): Promise<WebX509Certificate[][]> {
  const issuers = await findValidIssuers(cert, localCerts);
  if (issuers.length === 0) {
    throw new Error('no valid certificate path found');
  }

  const paths: WebX509Certificate[][] = [];
  for (const issuer of issuers) {
    if (issuer.equals(cert)) {
      paths.push([cert]);
      continue;
    }
    if (visited.has(issuer)) {
      continue;
    }
    const nextVisited = new Set(visited);
    nextVisited.add(issuer);
    try {
      const subPaths = await buildPaths(issuer, localCerts, nextVisited);
      for (const subPath of subPaths) {
        paths.push([issuer, ...subPath]);
      }
    } catch {
      // Try remaining issuer branches
    }
  }
  if (paths.length === 0) {
    throw new Error('no valid certificate path found');
  }
  return paths;
}

function checkCertificatePath(
  path: readonly WebX509Certificate[],
  purpose: 'code-signing' | 'timestamping',
): void {
  if (path.length < 1) {
    throw new Error('certificate chain must contain at least one certificate');
  }

  const requiredEku =
    purpose === 'timestamping' ? EKU_OID_TIMESTAMPING : EKU_OID_CODE_SIGNING;

  for (let index = 0; index < path.length; index += 1) {
    const cert = path[index]!;
    const seen = new Set<string>();
    for (const ext of cert.extensions) {
      if (seen.has(ext.oid)) {
        throw new Error(`duplicate certificate extension: ${ext.oid}`);
      }
      seen.add(ext.oid);
      if (ext.critical && !SUPPORTED_CRITICAL_EXTENSIONS.has(ext.oid)) {
        throw new Error(`unsupported critical certificate extension: ${ext.oid}`);
      }
    }

    const eku = cert.findExtension(EXTENSION_OID_EXTENDED_KEY_USAGE);
    if (eku !== undefined) {
      const seq = ASN1Node.parseDER(eku.rawValue);
      if (!seq.tag.isSequence() || seq.subs.length === 0) {
        throw new Error('invalid extended key usage');
      }
      const usages = seq.subs.map((u) => u.toOID());
      if (!usages.includes(requiredEku) && !usages.includes(EKU_OID_ANY)) {
        throw new Error('certificate extended key usage does not permit this purpose');
      }
      if (
        index === 0 &&
        purpose === 'timestamping' &&
        (!eku.critical || usages.length !== 1 || usages[0] !== requiredEku)
      ) {
        throw new Error('invalid timestamping extended key usage');
      }
    } else if (index === 0 && purpose === 'timestamping') {
      throw new Error('missing timestamping extended key usage');
    }
  }

  const leaf = path[0]!;
  const leafKu = leaf.keyUsageBits;
  if (
    leafKu !== undefined &&
    leafKu[0] !== 1 &&
    !(purpose === 'timestamping' && leafKu[1] === 1)
  ) {
    throw new Error('certificate key usage does not permit digital signatures');
  }

  if (path.length > 1 && leaf.basicConstraints?.isCA) {
    throw new Error('leaf certificate must not be a CA');
  }

  for (let i = 1; i < path.length; i += 1) {
    if (!path[i]!.isCA) {
      throw new Error('intermediate certificate is not a CA');
    }
  }

  for (let i = path.length - 2; i >= 0; i -= 1) {
    if (!constantTimeEqual(path[i]!.issuer, path[i + 1]!.subject)) {
      throw new Error('incorrect certificate name chaining');
    }
  }

  for (let i = 0; i < path.length; i += 1) {
    const bc = path[i]!.basicConstraints;
    if (bc?.isCA && bc.pathLenConstraint !== undefined) {
      if (bc.pathLenConstraint < 0n || bc.pathLenConstraint < BigInt(i - 1)) {
        throw new Error('path length constraint exceeded');
      }
    }
  }
}

export async function verifySingleCaChain(params: {
  readonly untrustedCert: WebX509Certificate;
  readonly trustedCerts: readonly WebX509Certificate[];
  readonly timestamp: Date;
  readonly purpose: 'code-signing' | 'timestamping';
}): Promise<WebX509Certificate[]> {
  const { untrustedCert, trustedCerts, timestamp, purpose } = params;
  const localCerts = dedupeCerts([...trustedCerts, untrustedCert]);

  let paths = await buildPaths(untrustedCert, localCerts, new Set([untrustedCert]));
  paths = paths.filter((p) => p.some((c) => trustedCerts.some((t) => t.equals(c))));
  if (paths.length === 0) {
    throw new Error('no trusted certificate path found');
  }

  const shortest = paths.reduce((prev, curr) => (prev.length < curr.length ? prev : curr));
  const fullPath = [untrustedCert, ...shortest].slice(0, -1);

  checkCertificatePath(fullPath, purpose);

  for (const cert of fullPath) {
    if (!cert.validForDate(timestamp)) {
      throw new Error('certificate is not valid or expired at the specified date');
    }
  }

  return fullPath;
}

export async function verifyCertificateChain(
  timestamp: Date,
  leaf: WebX509Certificate,
  certificateAuthorities: readonly WebCertAuthority[],
  purpose: 'code-signing' | 'timestamping',
): Promise<WebX509Certificate[]> {
  const cas = filterCertAuthorities(certificateAuthorities, timestamp);
  let lastError: unknown;

  for (const ca of cas) {
    try {
      return await verifySingleCaChain({
        untrustedCert: leaf,
        trustedCerts: ca.certChain,
        timestamp,
        purpose,
      });
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Failed to verify certificate chain${lastError instanceof Error ? `: ${lastError.message}` : ''}`,
  );
}

/**
 * Verify all embedded CT Signed Certificate Timestamps (SCTs) on `leaf` against `ctlogs`.
 * Returns the verified CT log IDs.
 */
export async function verifySCTs(
  leaf: WebX509Certificate,
  issuer: WebX509Certificate | undefined,
  ctlogs: readonly WebTLogAuthority[],
): Promise<Uint8Array[]> {
  const extracted = leaf.extractSctsAndPreCertTbs();
  if (extracted === null || extracted.scts.length === 0) {
    return [];
  }
  if (issuer === undefined) {
    throw new Error('SCT verification failed: missing issuer certificate');
  }

  // RFC 6962 §3.2 PreCert = issuer_key_hash (32B) || uint24(tbs_len) || tbs
  const issuerId = sha256(issuer.publicKeyDer);
  const tbsLen = extracted.preCertTbsDer.length;
  if (tbsLen > 0xffffff) {
    throw new Error('SCT PreCert TBS exceeds uint24 limit');
  }
  const tbsLenBytes = new Uint8Array([(tbsLen >>> 16) & 0xff, (tbsLen >>> 8) & 0xff, tbsLen & 0xff]);
  const preCert = concatBytes(issuerId, tbsLenBytes, extracted.preCertTbsDer);

  const verifiedLogIds: Uint8Array[] = [];
  for (const sct of extracted.scts) {
    const validCtLogs = filterTLogAuthorities(ctlogs, {
      logId: sct.logId,
      targetDate: sct.datetime,
    });

    const extLen = sct.extensions.length;
    const digitallySigned = concatBytes(
      new Uint8Array([sct.version, 0x00]),
      sct.timestampBytes,
      new Uint8Array([0x00, 0x01]),
      preCert,
      new Uint8Array([(extLen >>> 8) & 0xff, extLen & 0xff]),
      sct.extensions,
    );

    let ok = false;
    for (const log of validCtLogs) {
      if (
        await verifySignatureWebCrypto({
          data: digitallySigned,
          publicKey: log.publicKey,
          signature: sct.signature,
          hashAlgorithm: sct.hashAlgorithm,
        })
      ) {
        ok = true;
        break;
      }
    }
    if (!ok) {
      throw new Error('SCT verification failed');
    }
    verifiedLogIds.push(sct.logId);
  }

  return verifiedLogIds;
}
