/**
 * Real UI smoke test — renderer in a DOM, wired to a real running local service.
 *
 * It proves the chain that the acceptance criteria depend on:
 *   React screen → renderer transport → service HTTP API → SQLite.
 *
 * Requires the service to be running (npm run dev:service). If it is not reachable
 * the suite is skipped instead of failing, so `npm test` stays honest on a machine
 * with no service; run `ISP_UI_E2E=1 npm run test:ui -w @isp/desktop` when it is up.
 *
 * NOTE: Electron-specific IPC (preload bridge) cannot be exercised outside Electron;
 * this test drives the browser transport, which uses the same UI code paths.
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../src/renderer/App';
import { logout } from '../src/renderer/lib/bridge';

const BASE = process.env.ISP_TEST_SERVICE ?? 'http://127.0.0.1:8787';

async function serviceReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

const reachable = await serviceReachable();
const suite = describe.skipIf(!reachable);

function setValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }
  throw new Error('انتهت مدة الانتظار دون تحقق الشرط');
}

/** Reset the renderer to a logged-out state (memory token + fresh root). */
async function resetAuth(): Promise<void> {
  await logout().catch(() => undefined);
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(() => container.textContent!.includes('اسم المستخدم'));
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  // React 19 act() support inside jsdom
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;

  // Point the renderer transport at the test service and stub the socket.
  const realFetch = global.fetch;
  global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return realFetch(url.startsWith('http') ? url : `${BASE}${url}`, init);
  }) as typeof fetch;

  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    addEventListener(): void {
      /* no-op */
    }
    close(): void {
      /* no-op */
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global as any).WebSocket = FakeSocket;

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterAll(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

suite('renderer ↔ local service (real HTTP)', () => {
  it('logs in and renders real dashboard data', async () => {
    await act(async () => {
      root.render(React.createElement(App));
    });

    await waitFor(() => container.textContent!.includes('اسم المستخدم'));

    const inputs = Array.from(container.querySelectorAll('input'));
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      setValue(inputs[0], 'admin');
      setValue(inputs[1], 'Admin@123');
    });

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    // Dashboard is only reachable after a real authenticated API round-trip.
    await waitFor(() => container.textContent!.includes('مبيعات اليوم'), 15_000);
    expect(container.textContent).toContain('لوحة التحكم');
    expect(container.textContent).toContain('أصناف بلا سعر');

    // Navigate to the pricing screen using the real sidebar button.
    const navButtons = Array.from(container.querySelectorAll('button')).filter((b) => {
      const text = (b.textContent ?? '').trim();
      return text.endsWith('الأسعار') && b.className.includes('nav-item');
    });
    expect(navButtons.length).toBe(1);
    await act(async () => {
      navButtons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => container.textContent!.includes('السعر الساري'));
  });

  it('rejects a wrong password and shows the real service message', async () => {
    await resetAuth();

    const inputs = Array.from(container.querySelectorAll('input'));
    await act(async () => {
      setValue(inputs[0], 'admin');
      setValue(inputs[1], 'definitely-wrong');
    });
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    await waitFor(() => container.textContent!.includes('اسم المستخدم أو كلمة المرور غير صحيحة'), 10_000);
    expect(container.textContent).not.toContain('مبيعات اليوم');
  });
});

suite('sandboxed-frame resilience', () => {
  it('still logs in when sessionStorage throws SecurityError (preview iframe case)', async () => {
    // Simulate an iframe without allow-same-origin: every storage access throws.
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });

    try {
      await resetAuth();

      const inputs = Array.from(container.querySelectorAll('input'));
      await act(async () => {
        setValue(inputs[0], 'admin');
        setValue(inputs[1], 'Admin@123');
      });
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });

      // Login must complete: the token is held in memory when storage is unavailable.
      await waitFor(() => container.textContent!.includes('مبيعات اليوم'), 15_000);
      expect(container.textContent).toContain('لوحة التحكم');
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original);
    }
  });
});
