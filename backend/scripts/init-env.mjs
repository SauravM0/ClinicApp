import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const target = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(target)) { console.log('.env already exists; preserved.'); }
else {
  const owner = randomBytes(24).toString('hex');
  const app = randomBytes(24).toString('hex');
  writeFileSync(target, `DB_OWNER_PASSWORD=${owner}\nDB_APP_PASSWORD=${app}\nDATABASE_ADMIN_URL=postgresql://clinic_owner:${owner}@127.0.0.1:54329/clinic\nDATABASE_URL=postgresql://clinic_app:${app}@127.0.0.1:54329/clinic\nDEMO_PASSWORD=${randomBytes(18).toString('base64url')}\nTENANT_KEK_MASTER=${randomBytes(24).toString('hex')}\nQUEUE_WS_SECRET=${randomBytes(48).toString('hex')}\nAPI_PORT=4100\nAPI_HOST=127.0.0.1\n`, { mode: 0o600 });
  console.log('Created backend/.env with generated local credentials; values not printed.');
}
