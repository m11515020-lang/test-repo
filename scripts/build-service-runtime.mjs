#!/usr/bin/env node
/**
 * Build the runtime bundle for the local service.
 *
 * A packaged desktop app cannot run `npm install` on the user's machine, so the
 * service must ship with every byte it needs:
 *
 *   build/service/
 *     index.js            compiled Fastify service (apps/service/dist)
 *     node_modules/
 *       @isp/{shared,db,core}   compiled workspace packages
 *       @prisma/client + .prisma/client (generated WASM client)
 *       fastify, @fastify/websocket, zod, @node-rs/argon2, @libsql/client, libsql
 *     prisma/migrations/  the same SQL migrations the dev machine uses
 *
 * Electron then runs it with ELECTRON_RUN_AS_NODE=1 and resourcesPath/service/index.js.
 *
 * Usage: node scripts/build-service-runtime.mjs [--target-platform win32] [--arch x64]
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'build', 'service');

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const targetPlatform = argValue('--target-platform', process.platform);
const targetArch = argValue('--arch', process.arch);

const RUNTIME_DEPS = {
  '@prisma/adapter-libsql': '6.19.3',
  '@prisma/client': '6.19.3',
  '@node-rs/argon2': '^2.0.2',
  // @libsql/client is intentionally NOT pinned here: @prisma/adapter-libsql ships the
  // exact version it was built against. Installing a second, newer copy at the top
  // level caused SQLite "disk I/O error" failures under load.
  fastify: '^5.0.0',
  '@fastify/websocket': '^11.0.0',
  zod: '^4.0.0',
};

/** Recursive byte size — `du` does not exist on Windows. */
function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function formatSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

function log(msg) {
  console.log(`[build-runtime] ${msg}`);
}

function rmrf(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true });
}

function assertExists(p, label) {
  if (!fs.existsSync(p)) {
    throw new Error(`${label} غير موجود: ${p}\nشغّل أولاً: npm run build:deps && npm run build:service`);
  }
}

/** Copy a compiled workspace package into build/service/node_modules/@isp/<name>. */
function copyWorkspacePackage(name, dir) {
  const src = path.join(root, 'packages', dir);
  assertExists(path.join(src, 'dist'), `حزمة ${name} المبنية`);
  const dest = path.join(outDir, 'node_modules', '@isp', name);
  fs.mkdirSync(dest, { recursive: true });
  copyDir(path.join(src, 'dist'), path.join(dest, 'dist'));
  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  // Runtime package.json: main/types only, workspace deps resolved from the same node_modules.
  fs.writeFileSync(
    path.join(dest, 'package.json'),
    JSON.stringify(
      {
        name: pkg.name,
        version: pkg.version,
        main: 'dist/index.js',
        types: 'dist/index.d.ts',
        private: true,
      },
      null,
      2,
    ),
  );
  log(`copied ${pkg.name}`);
}

function prune(dir, platform) {
  const UNUSED_ENGINES = ['cockroachdb', 'mysql', 'postgresql', 'sqlserver'];
  const runtimeDir = path.join(dir, 'node_modules', '@prisma', 'client', 'runtime');
  let removed = 0;
  const drop = (file) => {
    fs.rmSync(file, { recursive: true, force: true });
    removed += 1;
  };

  if (fs.existsSync(runtimeDir)) {
    for (const entry of fs.readdirSync(runtimeDir)) {
      const isOtherEngine = UNUSED_ENGINES.some((engine) => entry.includes(engine));
      const isMap = entry.endsWith('.map');
      if (isOtherEngine || isMap) drop(path.join(runtimeDir, entry));
    }
  }

  drop(path.join(dir, 'node_modules', '@types'));

  // Keep only the native bindings for the target platform.
  const nativeRoots = [
    path.join(dir, 'node_modules', '@libsql'),
    path.join(dir, 'node_modules', '@prisma', 'adapter-libsql', 'node_modules', '@libsql'),
    path.join(dir, 'node_modules', '@node-rs'),
  ];
  for (const root of nativeRoots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      const keep =
        (platform === 'linux' && entry.includes('linux')) ||
        (platform === 'win32' && entry.includes('win32')) ||
        (platform === 'darwin' && entry.includes('darwin')) ||
        !/-(linux|win32|darwin|freebsd|android)/.test(entry);
      if (!keep) drop(path.join(root, entry));
    }
  }

  log(`pruned ${removed} unnecessary files/folders for ${platform}`);
}

async function main() {
  log(`target: ${targetPlatform}-${targetArch}`);
  rmrf(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  // 1) Compiled service
  const serviceDist = path.join(root, 'apps', 'service', 'dist');
  assertExists(serviceDist, 'الخدمة المترجمة');
  copyDir(serviceDist, outDir);
  log('copied service dist');

  // 2) Migrations (the packaged app applies them at every start)
  const migrations = path.join(root, 'packages', 'db', 'prisma', 'migrations');
  assertExists(migrations, 'ملفات الهجرة');
  copyDir(migrations, path.join(outDir, 'prisma', 'migrations'));
  log('copied migrations');

  // 3) Production dependencies for the service only.
  //    Must run BEFORE copying the workspace packages: `npm install` prunes any
  //    folder under node_modules that is not a declared dependency.
  const runtimePkg = {
    name: 'isp-service-runtime',
    private: true,
    version: '0.0.0',
    description: 'Runtime dependencies for the packaged ISP-in-a-Box local service',
    dependencies: RUNTIME_DEPS,
  };
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(runtimePkg, null, 2));

  log(`installing runtime deps for ${targetPlatform}-${targetArch} (this can take a minute)…`);
  const npmArgs = ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'];
  if (targetPlatform !== process.platform || targetArch !== process.arch) {
    npmArgs.push(`--os=${targetPlatform}`, `--cpu=${targetArch}`);
  }
  // Windows only exposes npm as a shell script (npm.cmd), and Node refuses to
  // spawn .cmd files without a shell (EINVAL), so run it through the shell there.
  if (process.platform === 'win32') {
    execSync(`npm ${npmArgs.join(' ')}`, { cwd: outDir, stdio: 'inherit' });
  } else {
    execFileSync('npm', npmArgs, { cwd: outDir, stdio: 'inherit' });
  }

  // 4) Workspace packages (after npm install so they are not pruned)
  copyWorkspacePackage('shared', 'shared');
  copyWorkspacePackage('db', 'db');
  copyWorkspacePackage('core', 'core');

  // The db package also looks next to itself (node_modules/@isp/db/prisma/migrations).
  copyDir(migrations, path.join(outDir, 'node_modules', '@isp', 'db', 'prisma', 'migrations'));
  log('copied migrations into @isp/db package');

  // 5) Generated Prisma client (WASM, platform independent)
  const generated = path.join(root, 'node_modules', '.prisma', 'client');
  assertExists(generated, 'عميل Prisma المولد');
  copyDir(generated, path.join(outDir, 'node_modules', '.prisma', 'client'));
  log('copied generated Prisma client');

  // 6) Prune what a desktop install never needs: Prisma engines for other
  //    databases, source maps, type packages, and native bindings for other OSes.
  prune(outDir, targetPlatform);

  // 7) Sanity: the entry point and its first require must resolve.
  assertExists(path.join(outDir, 'index.js'), 'نقطة تشغيل الخدمة');
  assertExists(path.join(outDir, 'node_modules', 'fastify'), 'fastify');
  assertExists(path.join(outDir, 'node_modules', '@isp', 'core'), '@isp/core');
  assertExists(
    path.join(outDir, 'prisma', 'migrations'),
    'مجلد الهجرات داخل حزمة التشغيل',
  );

  log(`done → ${path.relative(root, outDir)} (${formatSize(dirSize(outDir))})`);
  log('runtime entry: build/service/index.js');
}

main().catch((err) => {
  console.error('[build-runtime] FAILED:', err.message);
  process.exit(1);
});
