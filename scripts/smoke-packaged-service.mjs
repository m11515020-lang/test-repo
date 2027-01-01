#!/usr/bin/env node
/**
 * End-to-end smoke test of a PACKAGED service runtime.
 *
 * Runs the same code the desktop app runs — `resources/service/index.js` — as a
 * separate process against a throwaway database, then walks the real business
 * flow over HTTP: first-run setup → login → package + price → invoice →
 * dashboard. No mocks, no direct database access.
 *
 * Usage:
 *   node scripts/smoke-packaged-service.mjs [--service build/service/index.js] [--port 8931]
 *
 * Exits 0 only when every step returns what the API promises.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const serviceEntry = path.resolve(root, argValue('--service', 'build/service/index.js'));
const port = Number(argValue('--port', '8931'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'isp-smoke-'));
const dbFile = path.join(dataDir, 'isp.db');

const results = [];
let failures = 0;

function check(label, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

function log(message) {
  console.log(`[smoke] ${message}`);
}

async function request(method, pathname, { token, body } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

/** Wait until the service reports the port it listens on. */
function startService() {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(serviceEntry)) {
      reject(new Error(`service entry not found: ${serviceEntry}`));
      return;
    }
    const child = spawn(process.execPath, [serviceEntry], {
      cwd: path.dirname(serviceEntry),
      env: {
        ...process.env,
        DATABASE_URL: `file:${dbFile.replace(/\\/g, '/')}`,
        ISP_DATA_DIR: dataDir,
        ISP_SERVICE_PORT: String(port),
        NODE_ENV: 'production',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`service did not start within 60s\n${output}`));
    }, 60_000);

    let output = '';
    const onData = (chunk) => {
      output += chunk.toString();
      const match = output.match(/ISP_SERVICE_LISTENING\s+(\d+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]), output: () => output });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`service exited with code ${code}\n${output}`));
    });
  });
}

async function main() {
  log(`service: ${path.relative(root, serviceEntry)}`);
  log(`database: ${dbFile}`);

  const service = await startService();
  log(`listening on ${service.port}`);

  try {
    // 1) Fresh install: schema migrations must have run, no users yet.
    const status = await request('GET', '/api/setup/status');
    check('GET /api/setup/status → 200', status.status === 200, `status ${status.status}`);
    check('fresh database needs setup', status.json?.needsSetup === true);
    check('no users before setup', status.json?.users === 0);

    // 2) First-run wizard.
    const bootstrap = await request('POST', '/api/setup/first-admin', {
      body: {
        companyName: 'شركة عدن للإنترنت',
        username: 'smoke-admin',
        password: 'Smoke@12345',
        displayName: 'مدير النظام',
        currencyCode: 'YER',
        currencyName: 'ريال يمني',
        baseCountryMinorUnit: 2,
      },
    });
    check(
      'POST /api/setup/first-admin → 201',
      bootstrap.status === 201,
      `status ${bootstrap.status} ${JSON.stringify(bootstrap.json)}`,
    );
    const currencyId = bootstrap.json?.currencyId;
    check('setup returned a currency', typeof currencyId === 'string');

    const replay = await request('POST', '/api/setup/first-admin', {
      body: {
        companyName: 'شركة أخرى',
        username: 'intruder',
        password: 'Intruder@123',
        displayName: 'Intruder',
        currencyCode: 'USD',
      },
    });
    check('setup self-locks after first admin → 409', replay.status === 409, `status ${replay.status}`);

    // 3) Login with the admin that was just created.
    const login = await request('POST', '/api/auth/login', {
      body: { username: 'smoke-admin', password: 'Smoke@12345' },
    });
    check('POST /api/auth/login → 200', login.status === 200, `status ${login.status}`);
    const token = login.json?.token;
    check('login returned a session token', typeof token === 'string' && token.length > 20);

    const me = await request('GET', '/api/auth/me', { token });
    check('GET /api/auth/me → 200', me.status === 200);
    check('setup admin is an administrator', me.json?.user?.roleName === 'Admin' || me.json?.user?.role?.name === 'Admin',
      JSON.stringify(me.json?.user?.roleName ?? me.json?.user?.role ?? null));

    // 4) Catalog + pricing (2500.00 = 250000 minor units).
    const pkg = await request('POST', '/api/packages', {
      token,
      body: { name: 'باقة 10 ميجا', durationDays: 30, quotaMB: 100_000, speedDownKbps: 10_000 },
    });
    check('POST /api/packages → 201', pkg.status === 201, `status ${pkg.status}`);
    const packageId = pkg.json?.item?.id;

    const price = await request('POST', '/api/pricing/set', {
      token,
      body: {
        itemKind: 'PACKAGE',
        itemId: packageId,
        scope: 'GLOBAL',
        currencyId,
        amountMinor: '250000',
        effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    check('POST /api/pricing/set → 201', price.status === 201, `status ${price.status}`);

    const resolved = await request(
      'GET',
      `/api/pricing/resolve?itemKind=PACKAGE&itemId=${packageId}&currencyId=${currencyId}`,
      { token },
    );
    check('price resolves to 250000 minor', resolved.status === 200 && resolved.json?.item?.amountMinor === '250000',
      `status ${resolved.status}`);

    // 5) Invoice snapshot: 2 × 250000 = 500000, against a promised format.
    const invoice = await request('POST', '/api/invoices', {
      token,
      body: {
        currencyId,
        lines: [{ itemKind: 'PACKAGE', itemId: packageId, qty: 2 }],
        status: 'PAID',
      },
    });
    check('POST /api/invoices → 201', invoice.status === 201, `status ${invoice.status} ${JSON.stringify(invoice.json)}`);
    const number = invoice.json?.item?.number;
    check('invoice number matches INV-YYYYMM-NNNNNN', /^INV-\d{6}-\d{6}$/.test(String(number ?? '')), String(number));
    check('invoice total is 500000 minor units', invoice.json?.item?.totalMinor === '500000',
      String(invoice.json?.item?.totalMinor));

    // 6) Dashboard reflects the invoice that was just issued.
    const dashboard = await request('GET', '/api/dashboard', { token });
    check('GET /api/dashboard → 200', dashboard.status === 200);
    const summary = dashboard.json?.item;
    check('dashboard counts the issued invoice', String(summary?.todayInvoices) === '1', String(summary?.todayInvoices));
    // Currency is YER with minorUnit 2 and no FX rate, so the base total equals the invoice total.
    check(
      'dashboard today total is 500000 base minor units',
      String(summary?.todayTotalBaseMinor) === '500000',
      String(summary?.todayTotalBaseMinor),
    );

    // 7) Auth is actually enforced.
    const unauth = await request('GET', '/api/packages');
    check('unauthenticated request is rejected → 401', unauth.status === 401, `status ${unauth.status}`);
  } finally {
    service.child.kill();
  }

  console.log('\n' + results.join('\n'));
  console.log(`\n[smoke] ${results.length - failures}/${results.length} checks passed`);
  if (failures > 0) {
    console.error(`[smoke] FAILED: ${failures} check(s)`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\n[smoke] ERROR:', err.message);
  console.log('\n' + results.join('\n'));
  process.exitCode = 1;
});
