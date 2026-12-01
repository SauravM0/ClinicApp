export function createQueueBoardWebSocket(server: import('node:http').Server, store: {
  consumeQueueTicket(claims: import('./queue-board.mjs').QueueBoardClaims): Promise<import('./store').Scope | null>;
  queueBoardSnapshot(scope: import('./store').Scope): Promise<Record<string, unknown>[]>;
}, secret: string | undefined, options?: { pollMs?: number; allowedOrigins?: string[] }): { close(): void };
