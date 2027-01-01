/** Tiny in-process event bus feeding the WebSocket channel. */
export interface Broadcast {
  type: string;
  data: unknown;
  at: string;
}

type Listener = (event: Broadcast) => void;

const listeners = new Set<Listener>();

export function onBroadcast(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emit(type: string, data: unknown = null): void {
  const event: Broadcast = { type, data, at: new Date().toISOString() };
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // A broken socket must never break a business transaction.
    }
  }
}
