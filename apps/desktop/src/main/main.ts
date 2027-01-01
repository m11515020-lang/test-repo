import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { startService, type ServiceHandle } from './service-manager';

/**
 * Electron shell.
 *
 * Security posture (fixed decisions):
 *  - contextIsolation: true, nodeIntegration: false, sandbox: true
 *  - the renderer never sees the session token: all HTTP and the WebSocket run here
 *  - the local service binds to 127.0.0.1 only
 */
let mainWindow: BrowserWindow | null = null;
let service: ServiceHandle | null = null;
let baseUrl = '';
let sessionToken: string | null = null;
let socket: WebSocket | null = null;
let quitting = false;

const isDev = !app.isPackaged;
const DEV_SERVER = process.env.ISP_DEV_SERVER ?? 'http://127.0.0.1:5173';

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function apiFetch(
  method: string,
  apiPath: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  if (!baseUrl) throw new Error('الخدمة المحلية غير جاهزة بعد');
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  const res = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: { code: 'BAD_RESPONSE', message: text.slice(0, 500) } };
  }
  return { status: res.status, data };
}

function connectSocket(token: string): void {
  try {
    socket?.close();
  } catch {
    /* ignore */
  }
  const wsUrl = `${baseUrl.replace('http://', 'ws://')}/ws?token=${encodeURIComponent(token)}`;
  socket = new WebSocket(wsUrl);
  socket.addEventListener('message', (event: MessageEvent) => {
    try {
      sendToRenderer('service:event', JSON.parse(String(event.data)));
    } catch {
      /* ignore malformed frames */
    }
  });
  socket.addEventListener('error', () => {
    sendToRenderer('service:event', {
      type: 'socket.error',
      data: { message: 'انقطع الاتصال بالخدمة المحلية' },
      at: new Date().toISOString(),
    });
  });
}

async function bootService(): Promise<void> {
  // One predictable folder: %APPDATA%\ISP-in-a-Box\data (see docs/RELEASE-NOTES-windows.md)
  const dataDir = path.join(app.getPath('userData'), 'data');
  service = await startService(app.getAppPath(), dataDir);
  baseUrl = `http://127.0.0.1:${service.port}`;
  service.onExit((code) => {
    sendToRenderer('service:down', { code });
    if (code !== 0 && !quitting) {
      dialog
        .showMessageBox({
          type: 'error',
          title: 'توقفت الخدمة المحلية',
          message: 'توقفت الخدمة المحلية بشكل غير متوقع. البيانات محفوظة ولم تفقد.',
          buttons: ['إعادة التشغيل', 'إغلاق التطبيق'],
          defaultId: 0,
        })
        .then(({ response }) => {
          if (response === 0) {
            app.relaunch();
            app.exit(1);
          } else {
            app.quit();
          }
        });
    }
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0f172a',
    title: 'ISP-in-a-Box',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // No in-app navigation to remote pages; external links open in the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? DEV_SERVER : 'file://';
    if (!url.startsWith(allowed)) event.preventDefault();
  });

  if (isDev && process.env.ISP_DEV_SERVER) {
    void mainWindow.loadURL(DEV_SERVER);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/* ------------------------------------------------------------------- IPC */

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  userData: app.getPath('userData'),
  dev: isDev,
}));

ipcMain.handle('service:status', () => ({
  ready: Boolean(baseUrl),
  port: service?.port ?? null,
  authenticated: Boolean(sessionToken),
}));

ipcMain.handle('auth:login', async (_e, input: { username: string; password: string }) => {
  const res = await apiFetch('POST', '/api/auth/login', input);
  if (res.status === 200 && res.data && typeof res.data === 'object') {
    const data = res.data as { token?: string };
    if (data.token) {
      sessionToken = data.token;
      connectSocket(data.token);
    }
  }
  return res;
});

ipcMain.handle('auth:logout', async () => {
  const res = await apiFetch('POST', '/api/auth/logout');
  sessionToken = null;
  try {
    socket?.close();
  } catch {
    /* ignore */
  }
  socket = null;
  return res;
});

ipcMain.handle('auth:session', () => ({ authenticated: Boolean(sessionToken) }));

ipcMain.handle(
  'api:request',
  async (_e, req: { method: string; path: string; body?: unknown }) => {
    return apiFetch(req.method, req.path, req.body);
  },
);

ipcMain.handle('dialog:pick-image', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'اختر الشعار',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const file = result.filePaths[0];
  const stat = fs.statSync(file);
  if (stat.size > 2 * 1024 * 1024) {
    return { error: 'حجم الصورة أكبر من 2 ميجابايت' };
  }
  const ext = path.extname(file).replace('.', '').toLowerCase();
  const mime = ext === 'jpg' ? 'jpeg' : ext;
  const base64 = fs.readFileSync(file).toString('base64');
  return { dataUrl: `data:image/${mime};base64,${base64}`, name: path.basename(file) };
});

ipcMain.handle('app:open-data-folder', async () => {
  await shell.openPath(app.getPath('userData'));
});

/* ------------------------------------------------------------- lifecycle */

app.whenReady().then(async () => {
  try {
    await bootService();
  } catch (err) {
    dialog.showErrorBox(
      'تعذر تشغيل الخدمة المحلية',
      `${(err as Error).message}\n\nالبيانات لم تُمس. أعد بناء المشروع (npm run build) ثم حاول مجدداً.`,
    );
    app.quit();
    return;
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async (event) => {
  quitting = true;
  if (!service) return;
  event.preventDefault();
  const current = service;
  service = null;
  try {
    socket?.close();
  } catch {
    /* ignore */
  }
  await current.stop();
  app.quit();
});
