// Escape user text before interpolating into an ILIKE pattern so `%` and `_`
// are treated literally (PostgreSQL default escape character is backslash).
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, ch => `\\${ch}`);
}

export function likeContains(value: string): string {
  return `%${escapeLike(value)}%`;
}
