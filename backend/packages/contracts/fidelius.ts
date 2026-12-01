import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const FIELD_PRIME = (1n << 255n) - 19n;
const CURVE_A = BigInt('0x2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA984914A144');
const CURVE_ORDER = BigInt('0x1000000000000000000000000000000014DEF9DEA2F79CD65812631A5CF5D3ED');
const GENERATOR = {
  x: BigInt('0x2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD245A'),
  y: BigInt('0x20AE19A1B8A086B4E01EDD2C7748D14C923D4D7E6D7C61B229E9C5A27ECED3D9'),
};

interface CurvePoint {
  x: bigint;
  y: bigint;
}

export interface FideliusKeyMaterial {
  privateKey: string;
  publicKey: string;
  x509PublicKey?: string;
  nonce: string;
}

export interface FideliusEncryptInput {
  plainText: string;
  senderNonce: string;
  requesterNonce: string;
  senderPrivateKey: string;
  requesterPublicKey: string;
}

export interface FideliusDecryptInput {
  cipherText: string;
  requesterNonce: string;
  senderNonce: string;
  requesterPrivateKey: string;
  senderPublicKey: string;
}

const mod = (value: bigint, modulus: bigint): bigint => {
  const result = value % modulus;
  return result >= 0n ? result : result + modulus;
};

const invert = (value: bigint, modulus: bigint): bigint => {
  if (value === 0n) {
    throw new Error('Fidelius curve inversion failed');
  }
  let oldR = mod(value, modulus);
  let r = modulus;
  let oldS = 1n;
  let s = 0n;
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldS, s] = [s, oldS - quotient * s];
  }
  if (oldR !== 1n) {
    throw new Error('Fidelius curve inversion failed');
  }
  return mod(oldS, modulus);
};

const addPoints = (left: CurvePoint | null, right: CurvePoint | null): CurvePoint | null => {
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  if (left.x === right.x && mod(left.y + right.y, FIELD_PRIME) === 0n) {
    return null;
  }
  const slope = left.x === right.x
    ? mod((3n * left.x * left.x + CURVE_A) * invert(2n * left.y, FIELD_PRIME), FIELD_PRIME)
    : mod((right.y - left.y) * invert(right.x - left.x, FIELD_PRIME), FIELD_PRIME);
  const x = mod(slope * slope - left.x - right.x, FIELD_PRIME);
  const y = mod(slope * (left.x - x) - left.y, FIELD_PRIME);
  return { x, y };
};

const multiplyPoint = (scalar: bigint, point: CurvePoint): CurvePoint => {
  let result: CurvePoint | null = null;
  let addend: CurvePoint | null = point;
  let exponent = mod(scalar, CURVE_ORDER);
  if (exponent === 0n) {
    throw new Error('Invalid Fidelius private key');
  }
  while (exponent > 0n) {
    if (exponent & 1n) {
      result = addPoints(result, addend);
    }
    addend = addPoints(addend, addend);
    exponent >>= 1n;
  }
  if (result === null) {
    throw new Error('Invalid Fidelius shared secret');
  }
  return result;
};

const fieldElementToBytes = (value: bigint): Buffer => Buffer.from(mod(value, FIELD_PRIME).toString(16).padStart(64, '0'), 'hex');

const decodeJavaBigInteger = (value: Buffer): bigint => {
  if (value.length === 0) {
    throw new Error('Invalid Fidelius private key');
  }
  const unsigned = BigInt(`0x${value.toString('hex')}`);
  const signed = (value[0]! & 0x80) === 0 ? unsigned : unsigned - (1n << BigInt(value.length * 8));
  return mod(signed, CURVE_ORDER);
};

export const encodeJavaBigInteger = (value: bigint): Buffer => {
  let hex = value.toString(16);
  if (hex.length % 2 === 1) {
    hex = `0${hex}`;
  }
  const bytes = Buffer.from(hex, 'hex');
  const width = Math.max(32, bytes.length);
  const fixedWidth = Buffer.concat([Buffer.alloc(width - bytes.length), bytes]);
  return (fixedWidth[0]! & 0x80) === 0 ? fixedWidth : Buffer.concat([Buffer.from([0]), fixedWidth]);
};

const decodePublicKey = (publicKey: string): CurvePoint => {
  const bytes = Buffer.from(publicKey, 'base64');
  if (bytes.length !== 65 || bytes[0] !== 4) {
    throw new Error('Fidelius public key must be an uncompressed Curve25519 point');
  }
  return {
    x: BigInt(`0x${bytes.subarray(1, 33).toString('hex')}`),
    y: BigInt(`0x${bytes.subarray(33, 65).toString('hex')}`),
  };
};

const encodePublicKey = (point: CurvePoint): string => Buffer.concat([
  Buffer.from([4]),
  fieldElementToBytes(point.x),
  fieldElementToBytes(point.y),
]).toString('base64');

const deriveSharedSecret = (privateKey: string, publicKey: string): Buffer => {
  const scalar = decodeJavaBigInteger(Buffer.from(privateKey, 'base64'));
  const sharedPoint = multiplyPoint(scalar, decodePublicKey(publicKey));
  return fieldElementToBytes(sharedPoint.x);
};

const deriveKeyAndIv = (
  senderNonce: string,
  requesterNonce: string,
  senderPrivateKey: string,
  requesterPublicKey: string,
): { key: Buffer; iv: Buffer } => {
  const senderNonceBytes = Buffer.from(senderNonce, 'base64');
  const requesterNonceBytes = Buffer.from(requesterNonce, 'base64');
  if (senderNonceBytes.length < 32 || requesterNonceBytes.length === 0) {
    throw new Error('Invalid Fidelius nonce');
  }
  const xor = Buffer.from(senderNonceBytes.map((value, index) => value ^ requesterNonceBytes[index % requesterNonceBytes.length]!));
  const salt = xor.subarray(0, 20);
  const iv = xor.subarray(xor.length - 12);
  const sharedSecret = deriveSharedSecret(senderPrivateKey, requesterPublicKey);
  const key = Buffer.from(hkdfSync('sha256', sharedSecret, salt, Buffer.alloc(0), 32));
  return { key, iv };
};

export const generateFideliusKeyMaterial = (): FideliusKeyMaterial => {
  let privateScalar = 0n;
  while (privateScalar === 0n) {
    privateScalar = mod(BigInt(`0x${randomBytes(32).toString('hex')}`), CURVE_ORDER);
  }
  const publicPoint = multiplyPoint(privateScalar, GENERATOR);
  return {
    privateKey: encodeJavaBigInteger(privateScalar).toString('base64'),
    publicKey: encodePublicKey(publicPoint),
    nonce: randomBytes(32).toString('base64'),
  };
};

export const encryptFidelius = (input: FideliusEncryptInput): string => {
  const { key, iv } = deriveKeyAndIv(
    input.senderNonce,
    input.requesterNonce,
    input.senderPrivateKey,
    input.requesterPublicKey,
  );
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(Buffer.from(input.plainText, 'utf8')), cipher.final()]);
  return Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64');
};

export const decryptFidelius = (input: FideliusDecryptInput): string => {
  const { key, iv } = deriveKeyAndIv(
    input.senderNonce,
    input.requesterNonce,
    input.requesterPrivateKey,
    input.senderPublicKey,
  );
  const payload = Buffer.from(input.cipherText, 'base64');
  if (payload.length <= 16) {
    throw new Error('Invalid Fidelius cipher text');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(payload.subarray(payload.length - 16));
  return Buffer.concat([decipher.update(payload.subarray(0, payload.length - 16)), decipher.final()]).toString('utf8');
};
