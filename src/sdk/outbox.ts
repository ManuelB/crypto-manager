import type { Event } from 'nostr-tools/pure';

const IDLE_MS = 8_000;
const MAX_WAITING = 100;

/**
 * Takes encrypted packets to the relays. A packet counts as delivered as soon as one relay accepts it.
 * Until then it stays in localStorage and is sent again on the next visit.
 */
export class Outbox {
  private readonly sockets = new Map<string, WebSocket>();
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly relays: readonly string[],
    private readonly key: string,
  ) {}

  add(event: Event): void {
    this.write([...this.read(), event].slice(-MAX_WAITING));
    this.deliver(event);
  }

  resend(): void {
    for (const event of this.read()) this.deliver(event);
  }

  /** Closes all connections and deletes what has not been delivered. */
  discard(): void {
    this.close();
    try {
      localStorage.removeItem(this.key);
    } catch {
      // No storage, nothing to delete.
    }
  }

  private deliver(event: Event): void {
    const message = JSON.stringify(['EVENT', event]);
    for (const relay of this.relays) {
      const socket = this.connect(relay);
      if (!socket) continue;
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
      else socket.addEventListener('open', () => socket.send(message), { once: true });
    }
    this.closeWhenIdle();
  }

  private connect(relay: string): WebSocket | null {
    const known = this.sockets.get(relay);
    if (known && known.readyState <= WebSocket.OPEN) return known;
    try {
      const socket = new WebSocket(relay);
      socket.addEventListener('message', (m) => this.onMessage(m.data));
      this.sockets.set(relay, socket);
      return socket;
    } catch {
      return null;
    }
  }

  private onMessage(data: unknown): void {
    try {
      const [type, id, accepted] = JSON.parse(String(data));
      if (type === 'OK' && accepted === true) this.write(this.read().filter((e) => e.id !== id));
    } catch {
      // An unintelligible answer is no reason to disturb the game.
    }
  }

  private closeWhenIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), IDLE_MS);
  }

  private close(): void {
    clearTimeout(this.idle);
    for (const socket of this.sockets.values()) socket.close();
    this.sockets.clear();
  }

  private read(): Event[] {
    try {
      const list = JSON.parse(localStorage.getItem(this.key) ?? '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private write(events: Event[]): void {
    try {
      if (events.length === 0) localStorage.removeItem(this.key);
      else localStorage.setItem(this.key, JSON.stringify(events));
    } catch {
      // Storage full or blocked: the packet is on its way anyway, it just will not be repeated.
    }
  }
}
