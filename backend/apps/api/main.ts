import { loadEnvFile } from 'node:process';
import { createApp } from './app';
import { Store } from './store';
import { createQueueBoardWebSocket } from './queue-websocket.mjs';
try { loadEnvFile('.env'); } catch { /* Container environment is sufficient. */ }
async function main() {
  const app = await createApp();
  const board = createQueueBoardWebSocket(app.getHttpServer(), app.get(Store), process.env.QUEUE_WS_SECRET);
  await app.listen(Number(process.env.API_PORT ?? 4100),process.env.API_HOST ?? '127.0.0.1');
  console.log('Clinic API listening; synthetic local prototype only.');
  const stop = async () => { board.close(); await app.close(); };
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
}
void main();
