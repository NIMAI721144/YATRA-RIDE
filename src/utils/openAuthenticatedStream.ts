export interface AuthenticatedStreamOptions {
  token: string;
  events: Record<string, (event: MessageEvent) => void>;
  onUnauthorized?: () => void;
}

export function openAuthenticatedStream({
  token,
  events,
  onUnauthorized,
}: AuthenticatedStreamOptions): () => void {
  let disposed = false;
  let activeEs: EventSource | null = null;
  let reconnectTimer: number | null = null;

  const registeredListeners: Array<[string, EventListener]> = Object.entries(events).map(
    ([name, handler]) => [name, handler as EventListener]
  );

  const cleanupEs = () => {
    if (!activeEs) return;
    for (const [name, listener] of registeredListeners) {
      activeEs.removeEventListener(name, listener);
    }
    activeEs.close();
    activeEs = null;
  };

  const connect = async () => {
    if (disposed || !token) return;
    try {
      const res = await fetch('/api/auth/sse-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        onUnauthorized?.();
        return;
      }
      if (!res.ok) {
        if (!disposed) {
          reconnectTimer = window.setTimeout(() => void connect(), 3000);
        }
        return;
      }
      const data = (await res.json()) as { ticket?: string };
      if (!data.ticket || disposed) return;

      cleanupEs();
      const es = new EventSource(`/api/stream?ticket=${encodeURIComponent(data.ticket)}`);
      for (const [name, listener] of registeredListeners) {
        es.addEventListener(name, listener);
      }
      es.onerror = () => {
        if (disposed) return;
        cleanupEs();
        reconnectTimer = window.setTimeout(() => void connect(), 2500);
      };
      activeEs = es;
    } catch {
      if (!disposed) {
        reconnectTimer = window.setTimeout(() => void connect(), 3000);
      }
    }
  };

  void connect();

  return () => {
    disposed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    cleanupEs();
  };
}
