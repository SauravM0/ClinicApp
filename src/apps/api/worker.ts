import { Store } from './store';

export async function drainOutbox(limit = 10) {
  const store = new Store();
  try { return await store.drainOutbox(limit); }
  finally { await store.onModuleDestroy(); }
}
