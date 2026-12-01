import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync(process.execPath,[resolve(backendRoot,'node_modules/eslint/bin/eslint.js'), '--config','eslint.config.mjs','apps','packages','scripts','tests','--max-warnings','0'],{ cwd:backendRoot,stdio:'inherit' });
process.exitCode = result.status ?? 1;
