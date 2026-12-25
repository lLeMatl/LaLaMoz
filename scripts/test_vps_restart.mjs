import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const scriptPath = new URL('../deploy/restart-vps.sh', import.meta.url);
const script = await readFile(scriptPath, 'utf8');
assert.match(script, /GUNICORN_UNIT="aop-gunicorn\.service"/);
assert.match(script, /systemctl restart "\$GUNICORN_UNIT"/);
assert.match(script, /nginx -t/);
assert.match(script, /systemctl reload-or-restart "\$NGINX_UNIT"/);
assert.match(script, /status.*ok/s);
assert.match(script, /db.*true/s);
assert.doesNotMatch(script, /systemctl\s+restart\s+gunicorn\.service/);

const plan = execFileSync('bash', [scriptPath.pathname, '--dry-run'], { encoding: 'utf8' });
assert.match(plan, /aop-gunicorn\.service/);
assert.match(plan, /nginx -t/);
assert.match(plan, /reload-or-start Nginx|Reload or start Nginx/);
assert.match(plan, /legacy unit name "gunicorn\.service" is not used/);
console.log('VPS restart helper uses the project service unit and validates backend health: OK');
