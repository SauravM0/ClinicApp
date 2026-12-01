import { loadEnvFile } from 'node:process';
import { createApp } from './app';
try { loadEnvFile('.env'); } catch { /* Container environment is sufficient. */ }
async function main() {
  const app = await createApp();
  await app.listen(Number(process.env.API_PORT ?? 4100),process.env.API_HOST ?? '127.0.0.1');
  console.log('Clinic API listening; synthetic local prototype only.');
}
void main();
