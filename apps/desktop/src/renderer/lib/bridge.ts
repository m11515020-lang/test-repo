/**
 * Renderer transport.
 *
 * Two modes, identical API surface:
 *  1. Electron: calls go through the preload bridge (window.isp) to the main process,
 *     which holds the session token. The renderer never sees the token.
 *  2. Browser (development preview): talks to the Vite proxy with the token kept in
 *     sessionStorage. Never used by the packaged app.
 */

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface IpcBridge {
  appInfo: () => Promise<{ version: string; platform: string; arch: string; userData: string; dev: boolean }>;
  serviceStatus: () => Promise<{ ready: boolean; port: number | null; authenticated: boolean }>;
  login: (username: string, password: string) => Promise<{ status: number; data: unknown }>;
  logout: () => Promise<{ status: number; data: unknown }>;
  session: () => Promise<{ authenticated: boolean }>;
  request: <T>(method: string, path: string, body?: unknown) => Promise<{ status: number; data: T }>;
  pickImage: () => Promise<{ dataUrl: string; name: string } | { error: string } | null>;
  openDataFolder: () => Promise<void>;
  onEvent: (cb: (event: unknown) => void) => () => void;
}

declare global {
  interface Window {
    isp?: IpcBridge;
  }
}

const TOKEN_KEY = 'isp.session.token';
const electron = typeof window !== 'undefined' ? window.isp : undefined;

export const isElectron = Boolean(electron);

/**
 * Browser-mode token storage.
 *
 * sessionStorage is not always available: a preview pane (or any sandboxed iframe)
 * can throw a SecurityError on access. The token therefore lives in memory first —
 * the app keeps working — and sessionStorage is only a best-effort mirror that
 * survives a page reload when the browser allows it. Electron mode never reaches
 * this code: the token is held by the main process.
 */
let memoryToken: string | null = null;

function safeStorage(): Storage | null {
  try {
    const storage = window.sessionStorage;
    const probe = '__isp_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

function browserToken(): string | null {
  if (memoryToken) return memoryToken;
  const storage = safeStorage();
  if (!storage) return null;
  try {
    memoryToken = storage.getItem(TOKEN_KEY);
  } catch {
    memoryToken = null;
  }
  return memoryToken;
}

function setBrowserToken(token: string | null): void {
  memoryToken = token;
  const storage = safeStorage();
  if (!storage) return;
  try {
    if (token) storage.setItem(TOKEN_KEY, token);
    else storage.removeItem(TOKEN_KEY);
  } catch {
    // Storage refused the write — the in-memory token is enough for this session.
  }
}

async function browserRequest(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = browserToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    // Network-level failure: the local service is not reachable from this page.
    throw new ApiError(
      'SERVICE_UNREACHABLE',
      `تعذّر الوصول إلى الخدمة المحلية (${(err as Error).message}). تأكد من تشغيلها ثم أعد المحاولة.`,
      0,
    );
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, data };
}

function unwrap<T>(result: { status: number; data: unknown }): T {
  if (result.status >= 400) {
    const body = result.data as { error?: ApiErrorShape } | null;
    const err = body?.error;
    throw new ApiError(
      err?.code ?? 'ERROR',
      err?.message ?? `فشل الطلب (${result.status})`,
      result.status,
      err?.details,
    );
  }
  return result.data as T;
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (electron) {
    return unwrap<T>(await electron.request<T>(method, path, body));
  }
  return unwrap<T>(await browserRequest(method, path, body));
}

export const api = {
  get: <T>(path: string): Promise<T> => request<T>('GET', path),
  post: <T>(path: string, body?: unknown): Promise<T> => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown): Promise<T> => request<T>('PATCH', path, body),
};

export async function login(username: string, password: string): Promise<{ token: string }> {
  const result = electron
    ? await electron.login(username, password)
    : await browserRequest('POST', '/api/auth/login', { username, password });
  const data = unwrap<{ token: string }>(result);
  if (!electron) setBrowserToken(data.token);
  return data;
}

export async function logout(): Promise<void> {
  try {
    if (electron) await electron.logout();
    else await browserRequest('POST', '/api/auth/logout');
  } finally {
    setBrowserToken(null);
  }
}

export async function hasSession(): Promise<boolean> {
  if (electron) return (await electron.session()).authenticated;
  return Boolean(browserToken());
}

export function subscribe(cb: (event: { type: string; data: unknown; at: string }) => void): () => void {
  if (electron) {
    return electron.onEvent((event) => cb(event as { type: string; data: unknown; at: string }));
  }
  const token = browserToken();
  if (!token) return () => undefined;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token)}`);
  ws.addEventListener('message', (e) => {
    try {
      cb(JSON.parse(String(e.data)));
    } catch {
      /* ignore */
    }
  });
  return () => ws.close();
}

export async function pickImage(): Promise<{ dataUrl: string; name: string } | null> {
  if (electron) {
    const result = await electron.pickImage();
    if (!result) return null;
    if ('error' in result) throw new ApiError('VALIDATION_ERROR', result.error, 422);
    return result;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (file.size > 2 * 1024 * 1024) {
        throw new ApiError('VALIDATION_ERROR', 'حجم الصورة أكبر من 2 ميجابايت', 422);
      }
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: String(reader.result), name: file.name });
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

export async function appInfo(): Promise<{ version: string; platform: string; arch: string; userData: string; dev: boolean } | null> {
  if (!electron) return null;
  return electron.appInfo();
}
