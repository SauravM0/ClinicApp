import { describe, expect, it } from 'vitest';
import {
  buildGlitchTipEnvelope,
  parseGlitchTipDsn,
  scrubObservabilityText,
} from '../../src/packages/observability/glitchtip';
import { isUmamiConfigured, sanitizeUmamiUrl } from '../../src/packages/observability/umami';

describe('GlitchTip DSN parsing and PHI scrubbing', () => {
  it('parses valid Sentry/GlitchTip DSN into ingest URL and key', () => {
    expect(parseGlitchTipDsn('https://abc123def@glitchtip.clinic.in/42')).toEqual({
      dsn: 'https://abc123def@glitchtip.clinic.in/42',
      ingestUrl: 'https://glitchtip.clinic.in/api/42/envelope/',
      publicKey: 'abc123def',
    });
    expect(parseGlitchTipDsn('http://key1@127.0.0.1:8000/1')).toEqual({
      dsn: 'http://key1@127.0.0.1:8000/1',
      ingestUrl: 'http://127.0.0.1:8000/api/1/envelope/',
      publicKey: 'key1',
    });
  });

  it('rejects empty, malformed, or credential-less DSNs cleanly', () => {
    expect(parseGlitchTipDsn(undefined)).toBeNull();
    expect(parseGlitchTipDsn('')).toBeNull();
    expect(parseGlitchTipDsn('https://glitchtip.clinic.in/42')).toBeNull();
    expect(parseGlitchTipDsn('not-a-url')).toBeNull();
  });

  it('scrubs PII/PHI patterns (emails, phones, ABHA, Bearer tokens, UUIDs, query params)', () => {
    const raw =
      'Failed for patient@example.com phone +919876543210 ABHA 12345678901234 Bearer tok_secret_xyz id 10000000-0000-4000-8000-000000000101 on /visits?q=Ramesh';
    const scrubbed = scrubObservabilityText(raw);
    expect(scrubbed).not.toContain('patient@example.com');
    expect(scrubbed).not.toContain('9876543210');
    expect(scrubbed).not.toContain('12345678901234');
    expect(scrubbed).not.toContain('tok_secret_xyz');
    expect(scrubbed).not.toContain('10000000-0000-4000-8000-000000000101');
    expect(scrubbed).not.toContain('Ramesh');
  });

  it('builds a valid Sentry-compatible GlitchTip envelope without raw PHI', () => {
    const parsed = parseGlitchTipDsn('https://pub@obs.clinic.in/7')!;
    const err = new Error('DB timeout for +919811122233 on /visits/10000000-0000-4000-8000-000000000101?token=secret');
    const envelope = buildGlitchTipEnvelope(parsed, err, {
      service: 'clinic-api',
      requestId: 'req-123',
      route: '/visits/10000000-0000-4000-8000-000000000101?patient=Asha',
      method: 'GET',
      environment: 'production',
    });
    const lines = envelope.trim().split('\n');
    expect(lines).toHaveLength(3);
    const header = JSON.parse(lines[0]!) as { dsn: string; sent_at: string };
    const itemHeader = JSON.parse(lines[1]!) as { type: string };
    const event = JSON.parse(lines[2]!) as {
      platform: string;
      environment: string;
      tags: Record<string, string>;
      exception: { values: { type: string; value: string }[] };
    };
    expect(header.dsn).toBe(parsed.dsn);
    expect(itemHeader.type).toBe('event');
    expect(event.platform).toBe('node');
    expect(event.environment).toBe('production');
    expect(event.tags.route).toBe('/visits/:id');
    expect(event.tags.request_id).toBe('req-123');
    expect(event.exception.values[0]?.value).not.toContain('9811122233');
    expect(event.exception.values[0]?.value).not.toContain('secret');
  });
});

describe('Umami PHI-safe URL sanitization', () => {
  it('strips query parameters, hashes, and replaces UUID path segments with :id', () => {
    expect(sanitizeUmamiUrl('/doctor/consult?visitId=10000000-0000-4000-8000-000000000101')).toBe('/doctor/consult');
    expect(sanitizeUmamiUrl('/patients/10000000-0000-4000-8000-000000000101/fhir#hash')).toBe('/patients/:id/fhir');
    expect(sanitizeUmamiUrl('/reception/patients?q=Sharma')).toBe('/reception/patients');
    expect(sanitizeUmamiUrl('')).toBe('/');
  });

  it('requires both script URL and website UUID to enable Umami', () => {
    expect(isUmamiConfigured('https://analytics.clinic.in/script.js', '11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUmamiConfigured('', '11111111-1111-4111-8111-111111111111')).toBe(false);
    expect(isUmamiConfigured('https://analytics.clinic.in/script.js', '')).toBe(false);
  });
});
