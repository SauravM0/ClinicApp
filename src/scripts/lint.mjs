import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const result = spawnSync(process.execPath,[resolve('node_modules/eslint/bin/eslint.js'), '--config','src/eslint.config.mjs','src/apps','src/packages','src/scripts','tests','--max-warnings','0'],{ cwd:resolve('..'),stdio:'inherit' });
process.exitCode = result.status ?? 1;
