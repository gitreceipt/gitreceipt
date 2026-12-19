import { constantTimeEqual, digestByName } from '../bytes.js';
import { ASN1Node } from './asn1.js';
import {
  ECDSA_SIGNATURE_ALGOS,
  OID_ED25519,
  OID_RSA_ENCRYPTION,
  OID_RSASSA_PSS,
  RSA_SIGNATURE_ALGOS,
  SHA2_HASH_ALGOS,
  verifySignatureWebCrypto,
  type HashAlgorithmName,
  type ParsedPublicKeyInfo,
} from './webcrypto.js';
import {
  filterCertAuthorities,
  verifySingleCaChain,
  type WebCertAuthority,
} from './x509.js';

const OID_PKCS9_CONTENT_TYPE_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_PKCS9_CONTENT_TYPE_TSTINFO = '1.2.840.113549.1.9.16.1.4';
const OID_PKCS9_CONTENT_TYPE_ATTR = '1.2.840.113549.1.9.3';
const OID_PKCS9_MESSAGE_DIGEST_KEY = '1.2.840.113549.1.9.4';

export class WebRFC3161Timestamp {
  readonly rawDer: Uint8Array;
  private readonly root: ASN1Node;

  private constructor(root: ASN1Node, rawDer: Uint8Array) {
    this.root = root;
    this.rawDer = rawDer;
    if (!root.tag.isSequence() || root.subs.length < 2) {
      throw new Error('Invalid RFC 3161 TimeStampResp: missing timeStampToken');
    }
  }

  static parse(der: Uint8Array): WebRFC3161Timestamp {
    const copy = new Uint8Array(der.length);
    copy.set(der);
    const root = ASN1Node.parseDER(copy);
    return new WebRFC3161Timestamp(root, copy);
  }

  get pkiStatus(): bigint {
    const statusInfo = this.root.subs[0];
    const status = statusInfo?.subs[0];
    if (status === undefined) {
      throw new Error('Invalid RFC 3161 PKIStatusInfo');
    }
    return status.toInteger();
  }

  private get timeStampToken(): ASN1Node {
    const token = this.root.subs[1];
    if (token === undefined || !token.tag.isSequence() || token.subs.length < 2) {
      throw new Error('timeStampToken is missing or malformed');
    }
    return token;
  }

  get contentType(): string {
    return this.timeStampToken.subs[0]!.toOID();
  }

  private get signedData(): ASN1Node {
    const ctx0 = this.timeStampToken.subs.find((s) => s.tag.isContextSpecific(0));
    const sd = ctx0?.subs[0];
    if (sd === undefined || !sd.tag.isSequence() || sd.subs.length < 4) {
      throw new Error('Invalid CMS SignedData');
    }
    return sd;
  }

  private get encapContentInfo(): ASN1Node {
    const eci = this.signedData.subs[2];
    if (eci === undefined || !eci.tag.isSequence() || eci.subs.length < 2) {
      throw new Error('Invalid CMS EncapsulatedContentInfo');
    }
    return eci;
  }

  get eContentType(): string {
    return this.encapContentInfo.subs[0]!.toOID();
  }

  private get tstInfoNode(): ASN1Node {
    const eContentWrapper = this.encapContentInfo.subs[1];
    if (eContentWrapper === undefined || !eContentWrapper.tag.isContextSpecific(0)) {
      throw new Error('Invalid CMS TSTInfo eContent wrapper (expected [0])');
    }
    const octet = eContentWrapper.subs[0];
    if (octet === undefined || !octet.tag.isOctetString()) {
      throw new Error('Invalid CMS TSTInfo eContent');
    }
    const tst = octet.parseEncapsulatedDER();
    if (!tst.tag.isSequence() || tst.subs.length < 5) {
      throw new Error('Invalid RFC 3161 TSTInfo');
    }
    return tst;
  }

  get signingTime(): Date {
    return this.tstInfoNode.subs[4]!.toDate();
  }

  private get messageImprint(): ASN1Node {
    const mi = this.tstInfoNode.subs[2];
    if (mi === undefined || !mi.tag.isSequence() || mi.subs.length !== 2) {
      throw new Error('Invalid TSTInfo MessageImprint');
    }
    return mi;
  }

  get messageImprintHashAlgorithm(): HashAlgorithmName {
    const oid = this.messageImprint.subs[0]?.subs[0]?.toOID();
    const algo = oid !== undefined ? SHA2_HASH_ALGOS[oid] : undefined;
    if (algo === undefined) {
      throw new Error(`Unsupported TSTInfo MessageImprint hash OID: ${oid ?? 'missing'}`);
    }
    return algo;
  }

  get messageImprintHashedMessage(): Uint8Array {
    const hashed = this.messageImprint.subs[1];
    if (hashed === undefined || !hashed.tag.isOctetString()) {
      throw new Error('Invalid TSTInfo hashedMessage');
    }
    return hashed.value;
  }

  private get signerInfo(): ASN1Node {
    const sd = this.signedData;
    const signerInfos = sd.subs[sd.subs.length - 1];
    if (signerInfos === undefined || !signerInfos.tag.isSet() || signerInfos.subs.length !== 1) {
      throw new Error('Invalid CMS SignerInfos (expected single signer)');
    }
    const si = signerInfos.subs[0];
    if (si === undefined || !si.tag.isSequence() || si.subs.length < 6) {
      throw new Error('Invalid CMS SignerInfo');
    }
    return si;
  }

  private get signerSid(): ASN1Node {
    const sid = this.signerInfo.subs[1];
    if (sid === undefined || !sid.tag.isSequence() || sid.subs.length < 2) {
      throw new Error('Invalid CMS SignerIdentifier (expected IssuerAndSerialNumber)');
    }
    return sid;
  }

  get signerIssuer(): Uint8Array {
    return this.signerSid.subs[0]!.value;
  }

  get signerSerialNumber(): Uint8Array {
    return this.signerSid.subs[1]!.value;
  }

  get signerDigestAlgorithm(): HashAlgorithmName {
    const oid = this.signerInfo.subs[2]?.subs[0]?.toOID();
    const algo = oid !== undefined ? SHA2_HASH_ALGOS[oid] : undefined;
    if (algo === undefined) {
      throw new Error(`Unsupported CMS SignerInfo digest OID: ${oid ?? 'missing'}`);
    }
    return algo;
  }

  private get signedAttrsIndex(): number {
    const idx = this.signerInfo.subs.findIndex((s) => s.tag.isContextSpecific(0));
    if (idx < 3) {
      throw new Error('CMS SignerInfo missing signedAttrs');
    }
    return idx;
  }

  private get signedAttrsNode(): ASN1Node {
    return this.signerInfo.subs[this.signedAttrsIndex]!;
  }

  get signatureAlgorithmOid(): string | undefined {
    const sigAlgObj = this.signerInfo.subs[this.signedAttrsIndex + 1];
    return sigAlgObj?.subs[0]?.toOID();
  }

  get signatureHashAlgorithm(): HashAlgorithmName | undefined {
    const oid = this.signatureAlgorithmOid;
    if (oid === undefined) {
      return undefined;
    }
    return ECDSA_SIGNATURE_ALGOS[oid] ?? RSA_SIGNATURE_ALGOS[oid];
  }

  get signatureValue(): Uint8Array {
    const sigValObj = this.signerInfo.subs[this.signedAttrsIndex + 2];
    if (sigValObj === undefined || !sigValObj.tag.isOctetString()) {
      throw new Error('CMS SignerInfo missing signatureValue');
    }
    return sigValObj.value;
  }

  async verify(artifactSignature: Uint8Array, publicKey: ParsedPublicKeyInfo): Promise<void> {
    if (this.pkiStatus !== 0n && this.pkiStatus !== 1n) {
      throw new Error(`RFC 3161 PKIStatus not granted: ${this.pkiStatus.toString()}`);
    }
    if (this.contentType !== OID_PKCS9_CONTENT_TYPE_SIGNED_DATA) {
      throw new Error(`incorrect content type: ${this.contentType}`);
    }
    if (this.eContentType !== OID_PKCS9_CONTENT_TYPE_TSTINFO) {
      throw new Error(`incorrect encapsulated content type: ${this.eContentType}`);
    }

    // 1. Verify TSTInfo messageImprint covers the DSSE signature bytes
    const computedArtifactDigest = digestByName(
      this.messageImprintHashAlgorithm,
      artifactSignature,
    );
    if (!constantTimeEqual(computedArtifactDigest, this.messageImprintHashedMessage)) {
      throw new Error('message imprint does not match artifact');
    }

    // 2. Verify CMS contentType and messageDigest signed attributes (unique, single-valued SET)
    const contentTypeAttrs = this.signedAttrsNode.subs.filter(
      (attr) => attr.subs[0]?.tag.isOID() && attr.subs[0].toOID() === OID_PKCS9_CONTENT_TYPE_ATTR,
    );
    if (contentTypeAttrs.length !== 1) {
      throw new Error('CMS SignerInfo must contain exactly one contentType attribute');
    }
    const ctSet = contentTypeAttrs[0]!.subs[1];
    if (ctSet === undefined || !ctSet.tag.isSet() || ctSet.subs.length !== 1) {
      throw new Error('Invalid CMS contentType attribute value set');
    }
    if (ctSet.subs[0]!.toOID() !== OID_PKCS9_CONTENT_TYPE_TSTINFO) {
      throw new Error('CMS SignerInfo contentType attribute does not match TSTInfo');
    }

    const msgDigestAttrs = this.signedAttrsNode.subs.filter(
      (attr) => attr.subs[0]?.tag.isOID() && attr.subs[0].toOID() === OID_PKCS9_MESSAGE_DIGEST_KEY,
    );
    if (msgDigestAttrs.length !== 1) {
      throw new Error('CMS SignerInfo must contain exactly one messageDigest attribute');
    }
    const mdSet = msgDigestAttrs[0]!.subs[1];
    if (
      mdSet === undefined ||
      !mdSet.tag.isSet() ||
      mdSet.subs.length !== 1 ||
      !mdSet.subs[0]!.tag.isOctetString()
    ) {
      throw new Error('Invalid CMS messageDigest attribute value');
    }
    const expectedDigest = mdSet.subs[0]!.value;
    const tstInfoDigest = digestByName(this.signerDigestAlgorithm, this.tstInfoNode.toDER());
    if (!constantTimeEqual(tstInfoDigest, expectedDigest)) {
      throw new Error('signed data does not match tstInfo');
    }

    // 3. Validate CMS signatureAlgorithm family matches publicKey.kind and verify signature over SET-tagged signedAttrs
    const sigAlgOid = this.signatureAlgorithmOid;
    if (sigAlgOid === undefined) {
      throw new Error('CMS SignerInfo missing signatureAlgorithm OID');
    }

    let hashAlgorithm: HashAlgorithmName | undefined;
    if (publicKey.kind === 'ec') {
      hashAlgorithm = ECDSA_SIGNATURE_ALGOS[sigAlgOid];
      if (hashAlgorithm === undefined) {
        throw new Error(`Unsupported ECDSA signatureAlgorithm OID in CMS: ${sigAlgOid}`);
      }
    } else if (publicKey.kind === 'ed25519') {
      if (sigAlgOid !== OID_ED25519) {
        throw new Error(`Mismatched Ed25519 signatureAlgorithm OID in CMS: ${sigAlgOid}`);
      }
    } else {
      // RSA: allow explicit RSA_SIGNATURE_ALGOS, bare rsaEncryption (RFC 5652 -> signerDigestAlgorithm), or RSA-PSS
      if (sigAlgOid === OID_RSA_ENCRYPTION || sigAlgOid === OID_RSASSA_PSS) {
        hashAlgorithm = this.signerDigestAlgorithm;
      } else {
        hashAlgorithm = RSA_SIGNATURE_ALGOS[sigAlgOid];
        if (hashAlgorithm === undefined) {
          throw new Error(`Unsupported RSA signatureAlgorithm OID in CMS: ${sigAlgOid}`);
        }
      }
    }

    const signedAttrsDer = this.signedAttrsNode.toDERWithTag(0x31);
    const ok = await verifySignatureWebCrypto({
      data: signedAttrsDer,
      publicKey,
      signature: this.signatureValue,
      ...(hashAlgorithm !== undefined ? { hashAlgorithm } : {}),
    });
    if (!ok) {
      throw new Error('RFC 3161 signature verification failed');
    }
  }
}

export async function verifyRFC3161Timestamp(
  timestamp: WebRFC3161Timestamp,
  artifactSignature: Uint8Array,
  timestampAuthorities: readonly WebCertAuthority[],
): Promise<WebCertAuthority> {
  const signingTime = timestamp.signingTime;
  const validAtTime = filterCertAuthorities(timestampAuthorities, signingTime);
  const matching = validAtTime.filter((ca) => {
    const leaf = ca.certChain[0];
    return (
      leaf !== undefined &&
      constantTimeEqual(leaf.serialNumber, timestamp.signerSerialNumber) &&
      constantTimeEqual(leaf.issuer, timestamp.signerIssuer)
    );
  });

  for (const ca of matching) {
    const [leaf, ...cas] = ca.certChain;
    if (leaf === undefined) {
      continue;
    }
    try {
      await verifySingleCaChain({
        untrustedCert: leaf,
        trustedCerts: cas,
        timestamp: signingTime,
        purpose: 'timestamping',
      });
      await timestamp.verify(artifactSignature, leaf.parsedPublicKey);
      return ca;
    } catch {
      // Try next matching TSA authority
    }
  }

  throw new Error('timestamp could not be verified');
}
