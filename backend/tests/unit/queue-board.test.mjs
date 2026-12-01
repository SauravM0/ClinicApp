import test from 'node:test';
import assert from 'node:assert/strict';
import { publicQueueEvent, signBoardTicket, verifyBoardTicket } from '../../apps/api/queue-board.mjs';

test('public queue events expose only token, station, and coarse state', () => {
  const event = publicQueueEvent({
    id: 'visit-1', token_no: 'A-12', state: 'IN_CONSULT', patient_id: 'patient-1',
    patient_name: 'Synthetic Patient', phone: '9999999999', abha: '12345678901234', diagnosis: 'private',
  });
  assert.deepEqual(event, {
    type: 'queue.token.updated',
    token: { token_number: 'A-12', station: 'IN_CONSULT', coarse_state: 'ACTIVE' },
  });
});

test('signed board tickets validate claims and reject tampering/expiry', () => {
  const secret = 'unit-test-secret-long-enough-123456';
  const claims = { tenant_id: 'tenant-1', branch_id: 'branch-1', user_id: 'user-1', role: 'reception', exp: 2000, jti: 'ticket-1' };
  const token = signBoardTicket(claims, secret);
  assert.deepEqual(verifyBoardTicket(token, secret, 1000), claims);
  assert.throws(() => verifyBoardTicket(`${token.slice(0, -1)}x`, secret, 1000));
  assert.throws(() => verifyBoardTicket(token, secret, 2000));
});
