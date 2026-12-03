import { describe, expect, it } from 'vitest';
import { statusTone } from '../../src/apps/web/shared/status-tone';

describe('Penpot semantic status tone mapping', () => {
  it('maps positive/healthy clinical & operational states to ok', () => {
    expect(statusTone('VERIFIED')).toBe('ok');
    expect(statusTone('PAID')).toBe('ok');
    expect(statusTone('AVAILABLE')).toBe('ok');
    expect(statusTone('ENABLED')).toBe('ok');
    expect(statusTone('SELLABLE')).toBe('ok');
    expect(statusTone('ACKNOWLEDGED')).toBe('ok');
  });

  it('maps in-progress or caution states to warn', () => {
    expect(statusTone('WARNING')).toBe('warn');
    expect(statusTone('WAITING_DOCTOR')).toBe('warn');
    expect(statusTone('IN_CONSULT')).toBe('warn');
    expect(statusTone('CLEANING')).toBe('warn');
    expect(statusTone('RESULT_DRAFT')).toBe('warn');
    expect(statusTone('PARTIALLY_PAID')).toBe('warn');
  });

  it('maps critical, breached, quarantined, or disabled states to danger', () => {
    expect(statusTone('CRITICAL')).toBe('danger');
    expect(statusTone('BREACHED')).toBe('danger');
    expect(statusTone('QUARANTINED')).toBe('danger');
    expect(statusTone('DISABLED')).toBe('danger');
    expect(statusTone('REJECTED')).toBe('danger');
    expect(statusTone('OPEN')).toBe('danger');
  });

  it('falls back to neutral for unrecognized values', () => {
    expect(statusTone('CUSTOM_STATE')).toBe('neutral');
    expect(statusTone('')).toBe('neutral');
  });
});
