import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Owns the local TypeScript service process.
 *
 * The service is a plain Node program; we run it with the Electron binary in
 * "run as node" mode so a packaged install does not need Node.js on the machine.
 * Closing the window stops the service, which never talks to routers directly in
 * phase 1 — router connectivity is a phase 2 concern that lives on the router.
 */
export interface ServiceHandle {
  port: number;
  pid: number;
  stop: () => Promise<void>;
  onExit: (cb: (code: number | null) => void) => void;
}

export interface StartOptions {
  /** Absolute path to apps/service/dist/index.js */
  entry: string;
  dataDir: string;
  timeoutMs?: number;
}

function serviceEntryPath(appPath: string): string {
  // Packaged: resources/service/index.js — Development: <repo>/apps/service/dist/index.js
  const candidates = [
    path.join(process.resourcesPath ?? '', 'service', 'index.js'),
    path.join(appPath, 'apps', 'service', 'dist', 'index.js'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `لم يتم العثور على ملف الخدمة المحلية. تم البحث في:\n${candidates.join('\n')}\nشغّل: npm run build`,
  );
}

export async function startService(appPath: string, dataDir: string, timeoutMs = 30_000): Promise<ServiceHandle> {
  const entry = serviceEntryPath(appPath);
  fs.mkdirSync(dataDir, { recursive: true });

  const child: ChildProcess = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ISP_DATA_DIR: dataDir,
      // forward slashes: libsql parses file: URLs, not Windows backslashes
      DATABASE_URL: `file:${path.join(dataDir, 'isp.db').replace(/\\/g, '/')}`,
      ISP_SERVICE_PORT: '0', // let the OS pick a free loopback port
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const port = await new Promise<number>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`الخدمة المحلية لم تستجب خلال ${Math.round(timeoutMs / 1000)} ثانية`));
    }, timeoutMs);

    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8');
      const match = /ISP_SERVICE_LISTENING\s+(\d+)/.exec(buffer);
      if (match) {
        cleanup();
        resolve(Number(match[1]));
      }
      // Keep the log bounded in memory
      if (buffer.length > 64_000) buffer = buffer.slice(-32_000);
    };
    const onErr = (chunk: Buffer): void => {
      console.error('[service stderr]', chunk.toString('utf8'));
    };
    const onExit = (code: number | null): void => {
      cleanup();
      reject(new Error(`توقفت الخدمة المحلية أثناء التشغيل (رمز الخروج ${code})`));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off('data', onData);
      child.stderr?.off('data', onErr);
      child.off('exit', onExit);
    };

    child.stdout?.on('data', onData);
    child.stderr?.on('data', onErr);
    child.once('exit', onExit);
  });

  const listeners: Array<(code: number | null) => void> = [];
  child.once('exit', (code) => {
    for (const cb of listeners) cb(code);
  });

  return {
    port,
    pid: child.pid ?? -1,
    onExit: (cb) => listeners.push(cb),
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.killed) {
          resolve();
          return;
        }
        const force = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* already gone */
          }
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(force);
          resolve();
        });
        child.kill('SIGTERM');
      }),
  };
}
