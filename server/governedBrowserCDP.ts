export type BrowserWebSocket = {
  onopen: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
};
export type BrowserWebSocketFactory = (url: string) => BrowserWebSocket;
export type BrowserCDPEvent = { method: string; params: Record<string, unknown>; sessionId?: string };
type PendingCall = { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export const BROWSER_CDP_MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** Node 22's global WebSocket is the production transport; tests inject a fake endpoint. */
export function defaultBrowserWebSocketFactory(url: string): BrowserWebSocket { return new WebSocket(url, { maxPayload: BROWSER_CDP_MAX_FRAME_BYTES + 1024 } as any) as unknown as BrowserWebSocket; }
export class GovernedCDPClient {
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Set<(event: BrowserCDPEvent) => void>>();
  private readonly pendingMethods = new Map<number, string>();
  private socket: BrowserWebSocket | undefined;
  private sequence = 0;
  private closed = false;
  constructor(private readonly url: string, private readonly webSocketFactory: BrowserWebSocketFactory = defaultBrowserWebSocketFactory, private readonly callTimeoutMs = 5000) {
    if (!url.startsWith("ws://127.0.0.1:") && !url.startsWith("ws://localhost:")) throw new Error("CDP transport must connect to a loopback WebSocket endpoint.");
  }
  async connect(): Promise<void> {
    if (this.socket) throw new Error("CDP client is already connected.");
    const socket = this.webSocketFactory(this.url);
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { fail(new Error("CDP connection timed out.")); }, this.callTimeoutMs);
      const fail = (error: Error) => {
        if (settled) return;
        settled = true; clearTimeout(timer); socket.close(); reject(error);
      };
      socket.onopen = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
      socket.onerror = () => fail(new Error("CDP WebSocket connection failed."));
      socket.onclose = () => { this.closePending(new Error("CDP WebSocket closed.")); fail(new Error("CDP WebSocket closed before connecting.")); };
      socket.onmessage = event => {
        try {
          if (typeof event.data !== "string" || Buffer.byteLength(event.data, "utf8") > BROWSER_CDP_MAX_FRAME_BYTES) throw new Error("CDP frame exceeded bounded size.");
          const frame = JSON.parse(event.data) as { id?: number; result?: any; error?: { message?: string; code?: number }; method?: string; params?: Record<string, unknown>; sessionId?: string };
          if (frame.id !== undefined) {
            if (!Number.isSafeInteger(frame.id) || frame.id < 1) throw new Error("Invalid CDP response identifier.");
            const call = this.pending.get(frame.id);
            if (!call) return;
            this.pending.delete(frame.id); clearTimeout(call.timer);
            const method = this.pendingMethods.get(frame.id) ?? "unknown";
            this.pendingMethods.delete(frame.id);
            if (frame.error) call.reject(new Error(`CDP method ${method} failed (${frame.error.code ?? "unknown"}).`));
            else call.resolve(frame.result ?? {});
          } else if (frame.method) {
            if (frame.method.length > 100 || canonicalSize(frame.params ?? {}) > 1024 * 1024) throw new Error("CDP event exceeded bounds.");
            const method = frame.method;
            (this.listeners.get(method) ?? new Set()).forEach(listener => {
              try { listener({ method, params: frame.params ?? {}, ...(frame.sessionId ? { sessionId: frame.sessionId } : {}) }); } catch { /* an observer cannot abort the transport */ }
            });
          } else throw new Error("Invalid CDP frame.");
        } catch { this.close(new Error("Malformed or oversized CDP frame.")); }
      };
    });
  }
  private closePending(error: Error) {
    this.closed = true;
    for (const call of Array.from(this.pending.values())) { clearTimeout(call.timer); call.reject(error); }
    this.pending.clear();
    this.pendingMethods.clear();
    for (const set of Array.from(this.listeners.values())) set.clear();
    this.listeners.clear();
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (this.closed || !this.socket) throw new Error("CDP client is not connected.");
    if (!/^[A-Za-z]+\.[A-Za-z]+$/.test(method) || method.length > 100) throw new Error("Invalid CDP method.");
    const bytes = canonicalSize(params);
    if (!Number.isFinite(bytes) || bytes > 6 * 1024 * 1024) throw new Error("CDP parameters exceed bounds.");
    const id = ++this.sequence;
    if (id > 1_000_000) throw new Error("CDP call budget exhausted.");
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); this.pendingMethods.delete(id); reject(new Error(`CDP method ${method} timed out.`)); }, this.callTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.pendingMethods.set(id, method);
      try { this.socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch { clearTimeout(timer); this.pending.delete(id); this.pendingMethods.delete(id); reject(new Error("CDP send failed.")); }
    });
    // Fire-and-forget sends (dialog dismissal, teardown) must not surface as unhandled rejections when the socket closes.
    promise.catch(() => undefined);
    return promise;
  }
  on(method: string, listener: (event: BrowserCDPEvent) => void): () => void {
    if (this.closed) return () => undefined;
    const listeners = this.listeners.get(method) ?? new Set();
    listeners.add(listener); this.listeners.set(method, listeners);
    return () => { listeners.delete(listener); if (!listeners.size) this.listeners.delete(method); };
  }
  close(error: Error = new Error("CDP client closed.")) {
    const wasClosed = this.closed;
    this.closePending(error);
    if (!wasClosed) this.socket?.close();
  }
}
function canonicalSize(value: unknown): number { try { return Buffer.byteLength(JSON.stringify(value), "utf8"); } catch { return Infinity; } }
