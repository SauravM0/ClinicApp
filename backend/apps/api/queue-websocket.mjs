import { createHash } from 'node:crypto';
import { publicQueueEvent, verifyBoardTicket } from './queue-board.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 8192;

function frame(opcode, payload = Buffer.alloc(0)) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    throw new Error('WebSocket frame exceeds protocol limit');
  }
  return Buffer.concat([header, body]);
}

function closeSocket(socket, code = 1008, reason = 'Policy violation') {
  const text = Buffer.from(reason.slice(0, 100));
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(code, 0);
  text.copy(payload, 2);
  if (!socket.destroyed) socket.end(frame(0x8, payload));
}

export function createQueueBoardWebSocket(server, store, secret, { pollMs = 1000, allowedOrigins } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('QUEUE_WS_SECRET must contain at least 32 characters');
  const origins = new Set(allowedOrigins ?? ['http://localhost:3100', 'http://127.0.0.1:3100']);
  const clients = new Set();

  const onUpgrade = (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const key = request.headers['sec-websocket-key'];
    const origin = request.headers.origin;
    if (!['/ws/queue', '/api/v1/ws/queue'].includes(url.pathname) || request.headers.upgrade?.toLowerCase() !== 'websocket'
      || typeof key !== 'string' || (origin && !origins.has(origin))) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const client = { socket, buffer: Buffer.alloc(0), scope: null, snapshot: new Map(), authTimer: null, closed: false };
    clients.add(client);
    client.authTimer = setTimeout(() => closeSocket(socket), 5000);
    client.authTimer.unref?.();
    socket.on('data', chunk => { void receive(client, chunk); });
    socket.on('close', () => dispose(client));
    socket.on('error', () => dispose(client));
    if (head?.length) void receive(client, head);
  };

  const send = (client, value) => {
    if (!client.closed && !client.socket.destroyed) client.socket.write(frame(0x1, JSON.stringify(value)));
  };

  async function receive(client, chunk) {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    if (client.buffer.length > MAX_FRAME_BYTES + 14) return closeSocket(client.socket, 1009, 'Message too large');
    while (client.buffer.length >= 2) {
      const first = client.buffer[0];
      const second = client.buffer[1];
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (!fin || !masked || (first & 0x70) !== 0) return closeSocket(client.socket, 1002, 'Invalid client frame');
      if (length === 126) {
        if (client.buffer.length < 4) return;
        length = client.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) return closeSocket(client.socket, 1009, 'Message too large');
      if (length > MAX_FRAME_BYTES) return closeSocket(client.socket, 1009, 'Message too large');
      if (client.buffer.length < offset + 4 + length) return;
      const mask = client.buffer.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.from(client.buffer.subarray(offset, offset + length));
      client.buffer = client.buffer.subarray(offset + length);
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      if (opcode === 0x8) { closeSocket(client.socket, 1000, 'Closed'); return; }
      if (opcode === 0x9) { client.socket.write(frame(0xA, payload)); continue; }
      if (opcode !== 0x1) return closeSocket(client.socket, 1003, 'Text messages required');
      if (client.scope) return closeSocket(client.socket, 1008, 'Authentication already completed');
      let message;
      try { message = JSON.parse(payload.toString('utf8')); } catch { return closeSocket(client.socket, 1007, 'Invalid JSON'); }
      if (!message || message.type !== 'auth' || typeof message.ticket !== 'string') return closeSocket(client.socket);
      try {
        const claims = verifyBoardTicket(message.ticket, secret);
        const scope = await store.consumeQueueTicket(claims);
        if (!scope) return closeSocket(client.socket);
        client.scope = scope;
        clearTimeout(client.authTimer);
        const rows = await store.queueBoardSnapshot(scope);
        client.snapshot = new Map(rows.map(row => {
          const token = publicQueueEvent(row).token;
          return [token.token_number, token];
        }));
        send(client, { type: 'snapshot', tokens: [...client.snapshot.values()] });
      } catch {
        closeSocket(client.socket);
      }
    }
  }

  function dispose(client) {
    if (client.closed) return;
    client.closed = true;
    clearTimeout(client.authTimer);
    clients.delete(client);
  }

  const poll = setInterval(async () => {
    for (const client of clients) {
      if (!client.scope || client.closed) continue;
      try {
        const rows = await store.queueBoardSnapshot(client.scope);
        const next = new Map(rows.map(row => {
          const token = publicQueueEvent(row).token;
          return [token.token_number, token];
        }));
        for (const [number, token] of next) {
          if (JSON.stringify(client.snapshot.get(number)) !== JSON.stringify(token)) {
            send(client, { type: 'queue.token.updated', token });
          }
        }
        for (const number of client.snapshot.keys()) {
          if (!next.has(number)) send(client, { type: 'queue.token.removed', token_number: number });
        }
        client.snapshot = next;
      } catch {
        send(client, { type: 'error', code: 'QUEUE_UNAVAILABLE' });
      }
    }
  }, pollMs);
  poll.unref?.();
  server.on('upgrade', onUpgrade);

  return {
    close() {
      clearInterval(poll);
      server.off('upgrade', onUpgrade);
      for (const client of clients) closeSocket(client.socket, 1001, 'Server shutting down');
      clients.clear();
    },
  };
}
