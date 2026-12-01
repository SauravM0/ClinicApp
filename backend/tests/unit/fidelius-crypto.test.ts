import { describe, expect, it } from 'vitest';
import {
  decryptFidelius,
  encodeJavaBigInteger,
  encryptFidelius,
  generateFideliusKeyMaterial,
} from '../../packages/contracts/fidelius';

const CLI_VECTOR = {
  plainText: "Wormtail should never have been Potter cottage's secret keeper.",
  cipherText: 'pzMvVZNNVtJzqPkkxcCbBUWgDEBy/mBXIeT2dJWI16ZAQnnXUb9lI+S4k8XK6mgZSKKSRIHkcNvJpllnBg548wUgavBa0vCRRwdL6kY6Yw==',
  requesterPrivateKey: 'DMxHPri8d7IT23KgLk281zZenMfVHSdeamq0RhwlIBk=',
  requesterPublicKey: 'BAheD5rUqTy4V5xR4/6HWmYpopu5CO+KO8BECS0udNqUTSNo91TIqIIy1A4Vh+F94c+n9vAcwXU2bGcfsI5f69Y=',
  senderPrivateKey: 'AYhVZpbVeX4KS5Qm/W0+9Ye2q3rnVVGmqRICmseWni4=',
  senderPublicKey: 'BABVt+mpRLMXiQpIfEq6bj8hlXsdtXIxLsspmMgLNI1SR5mHgDVbjHO2A+U4QlMddGzqyEidzm1AkhtSxSO2Ahg=',
  senderNonce: 'lmXgblZwotx+DfBgKJF0lZXtAXgBEYr5khh79Zytr2Y=',
  requesterNonce: '6uj1RdDUbcpI3lVMZvijkMC8Te20O4Bcyz0SyivX8Eg=',
} as const;

describe('Fidelius CLI compatibility', () => {
  it('encodes small private scalars as a Java-compatible minimum 32-byte integer', () => {
    expect(encodeJavaBigInteger(1n)).toHaveLength(32);
  });

  it('decrypts the official CLI sample vector', () => {
    expect(decryptFidelius({
      cipherText: CLI_VECTOR.cipherText,
      requesterNonce: CLI_VECTOR.requesterNonce,
      senderNonce: CLI_VECTOR.senderNonce,
      requesterPrivateKey: CLI_VECTOR.requesterPrivateKey,
      senderPublicKey: CLI_VECTOR.senderPublicKey,
    })).toBe(CLI_VECTOR.plainText);
  });

  it('encrypts the official CLI sample vector byte-for-byte', () => {
    expect(encryptFidelius({
      plainText: CLI_VECTOR.plainText,
      senderNonce: CLI_VECTOR.senderNonce,
      requesterNonce: CLI_VECTOR.requesterNonce,
      senderPrivateKey: CLI_VECTOR.senderPrivateKey,
      requesterPublicKey: CLI_VECTOR.requesterPublicKey,
    })).toBe(CLI_VECTOR.cipherText);
  });

  it('generates CLI-compatible key material that round-trips synthetic FHIR JSON', () => {
    const sender = generateFideliusKeyMaterial();
    const requester = generateFideliusKeyMaterial();
    const plainText = JSON.stringify({ resourceType: 'Bundle', type: 'collection', entry: [] });
    const cipherText = encryptFidelius({
      plainText,
      senderNonce: sender.nonce,
      requesterNonce: requester.nonce,
      senderPrivateKey: sender.privateKey,
      requesterPublicKey: requester.publicKey,
    });

    expect(Buffer.from(sender.privateKey, 'base64').length).toBeGreaterThanOrEqual(32);
    expect(Buffer.from(sender.publicKey, 'base64')).toHaveLength(65);
    expect(Buffer.from(sender.publicKey, 'base64')[0]).toBe(4);
    expect(Buffer.from(sender.nonce, 'base64')).toHaveLength(32);
    expect(decryptFidelius({
      cipherText,
      requesterNonce: requester.nonce,
      senderNonce: sender.nonce,
      requesterPrivateKey: requester.privateKey,
      senderPublicKey: sender.publicKey,
    })).toBe(plainText);
  });
});
