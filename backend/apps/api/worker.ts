import { Store } from './store';

export async function drainOutbox(limit = 10) {
  const store = new Store();
  try { return await store.drainOutbox(limit); }
  finally { await store.onModuleDestroy(); }
}

export async function runWorker() {
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  while (!stopping) {
    const result = await drainOutbox(Number(process.env.OUTBOX_BATCH_SIZE ?? 10));
    const didWork = Number((result as { sent?: number }).sent ?? 0) > 0;
    await new Promise(resolve => setTimeout(resolve, didWork ? 100 : 1500));
  }
}

void runWorker().catch(error => { console.error('Outbox worker stopped after an unrecoverable error', error); process.exitCode = 1; });
