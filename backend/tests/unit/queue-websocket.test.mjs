import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createQueueBoardWebSocket } from '../../apps/api/queue-websocket.mjs';
import { signBoardTicket } from '../../apps/api/queue-board.mjs';

test('queue board authenticates a one-time ticket and emits a PHI-free snapshot', async () => {
  const secret = 'unit-test-secret-long-enough-123456';
  const claims = { tenant_id: 'tenant-1', branch_id: 'branch-1', user_id: 'user-1', role: 'reception', exp: Math.floor(Date.now() / 1000) + 30, jti: 'ticket-1' };
  const server = createServer();
  const consumed = [];
  const store = {
    consumeQueueTicket: async input => { consumed.push(input); return true; },
    queueBoardSnapshot: async () => [{ token_no: 'A-1', state: 'WAITING_DOCTOR', patient_name: 'Must not leak', patient_id: 'private-id' }],
  };
  const wsServer = createQueueBoardWebSocket(server, store, secret, { pollMs: 100000 });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/queue`);
  try {
    const first = await new Promise((resolve, reject) => {
      socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'auth', ticket: signBoardTicket(claims, secret) })), { once: true });
      socket.addEventListener('message', event => resolve(JSON.parse(event.data)), { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    assert.deepEqual(first, { type: 'snapshot', tokens: [{ token_number: 'A-1', station: 'WAITING_DOCTOR', coarse_state: 'WAITING' }] });
    assert.equal(consumed.length, 1);
    assert.equal(consumed[0].jti, 'ticket-1');
  } finally {
    socket.close();
    wsServer.close();
    await new Promise(resolve => server.close(resolve));
  }
});
