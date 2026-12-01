import { describe, expect, it } from 'vitest';
import { buildAbdmBundle } from '../../src/packages/contracts/abdm';
import { decryptFidelius } from '../../src/packages/contracts/fidelius';

const requester = {
  privateKey: 'DMxHPri8d7IT23KgLk281zZenMfVHSdeamq0RhwlIBk=',
  publicKey: 'BAheD5rUqTy4V5xR4/6HWmYpopu5CO+KO8BECS0udNqUTSNo91TIqIIy1A4Vh+F94c+n9vAcwXU2bGcfsI5f69Y=',
  nonce: '6uj1RdDUbcpI3lVMZvijkMC8Te20O4Bcyz0SyivX8Eg=',
};
const sender = {
  privateKey: 'AYhVZpbVeX4KS5Qm/W0+9Ye2q3rnVVGmqRICmseWni4=',
  publicKey: 'BABVt+mpRLMXiQpIfEq6bj8hlXsdtXIxLsspmMgLNI1SR5mHgDVbjHO2A+U4QlMddGzqyEidzm1AkhtSxSO2Ahg=',
  nonce: 'lmXgblZwotx+DfBgKJF0lZXtAXgBEYr5khh79Zytr2Y=',
};

describe('ABDM Fidelius external transfer envelope', () => {
  it('encrypts the FHIR content and exposes only public key material', () => {
    const result = buildAbdmBundle({
      tenantCode: 'ALPHA', patientId: '10000000-0000-4000-8000-000000000001', visitId: '10000000-0000-4000-8000-000000000002',
      careContextId: 'ctx-1', consentArtefactId: 'consent-1', language: 'en', assessment: 'Synthetic assessment',
      medications: [{ display_name: 'Synthetic tablet', route: 'oral' }],
      requesterPublicKey: requester.publicKey, requesterNonce: requester.nonce,
      senderPrivateKey: sender.privateKey, senderPublicKey: sender.publicKey, senderNonce: sender.nonce,
    });
    expect(result.encryptedPayload).toBeTruthy();
    expect(JSON.stringify(result.encryptedPayload)).not.toContain('Synthetic tablet');
    expect(result.encryptedPayload?.keyMaterial).toEqual({ publicKey: sender.publicKey, nonce: sender.nonce });
    const plain = decryptFidelius({
      cipherText: result.encryptedPayload!.encryptedContent,
      requesterNonce: requester.nonce, senderNonce: sender.nonce,
      requesterPrivateKey: requester.privateKey, senderPublicKey: sender.publicKey,
    });
    expect(JSON.parse(plain).bundle.resourceType).toBe('Bundle');
  });
});
