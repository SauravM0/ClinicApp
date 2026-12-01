export interface QueueBoardClaims {
  tenant_id: string;
  branch_id: string;
  user_id: string;
  role: string;
  exp: number;
  jti: string;
}
export function publicQueueEvent(row: Record<string, unknown>): {
  type: 'queue.token.updated';
  token: { token_number: string; station: string; coarse_state: string };
};
export function signBoardTicket(claims: QueueBoardClaims, secret: string): string;
export function verifyBoardTicket(token: string, secret: string, nowSeconds?: number): QueueBoardClaims;
