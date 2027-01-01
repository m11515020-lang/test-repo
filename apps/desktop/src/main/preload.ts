import { contextBridge, ipcRenderer } from 'electron';

/**
 * The only bridge between the isolated renderer and the main process.
 * No Node API, no filesystem, no token is exposed — every privileged action is
 * an explicit, typed IPC call.
 */
export interface ApiResult<T = unknown> {
  status: number;
  data: T;
}

const api = {
  appInfo: (): Promise<{ version: string; platform: string; arch: string; userData: string; dev: boolean }> =>
    ipcRenderer.invoke('app:info'),

  serviceStatus: (): Promise<{ ready: boolean; port: number | null; authenticated: boolean }> =>
    ipcRenderer.invoke('service:status'),

  login: (username: string, password: string): Promise<ApiResult> =>
    ipcRenderer.invoke('auth:login', { username, password }),

  logout: (): Promise<ApiResult> => ipcRenderer.invoke('auth:logout'),

  session: (): Promise<{ authenticated: boolean }> => ipcRenderer.invoke('auth:session'),

  request: <T = unknown>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> =>
    ipcRenderer.invoke('api:request', { method, path, body }),

  pickImage: (): Promise<{ dataUrl: string; name: string } | { error: string } | null> =>
    ipcRenderer.invoke('dialog:pick-image'),

  openDataFolder: (): Promise<void> => ipcRenderer.invoke('app:open-data-folder'),

  onEvent: (cb: (event: unknown) => void): (() => void) => {
    const listener = (_e: unknown, payload: unknown): void => cb(payload);
    ipcRenderer.on('service:event', listener);
    ipcRenderer.on('service:down', listener);
    return () => {
      ipcRenderer.off('service:event', listener);
      ipcRenderer.off('service:down', listener);
    };
  },
};

contextBridge.exposeInMainWorld('isp', api);

export type IspBridge = typeof api;
