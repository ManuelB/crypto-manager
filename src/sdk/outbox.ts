import type { Event } from 'nostr-tools/pure';
import { connectionsTo, type Connections } from '../shared/connections';

const MAX_WAITING = 100;

/**
 * Takes signed events to the relays. An event counts as delivered as soon as one relay accepts it.
 * Until then it stays in localStorage and is sent again on the next visit.
 */
export class Outbox {
  private readonly connections: Connections;

  constructor(
    relays: readonly string[],
    private readonly key: string,
  ) {
    this.connections = connectionsTo(relays);
  }

  add(event: Event): void {
    this.write([...this.read(), event].slice(-MAX_WAITING));
    this.deliver(event);
  }

  resend(): void {
    for (const event of this.read()) this.deliver(event);
  }

  /** Forgets what has not been delivered. */
  discard(): void {
    this.connections.drop(this.read().map((e) => e.id));
    this.write([]);
  }

  private deliver(event: Event): void {
    this.connections.send(event, () => this.write(this.read().filter((e) => e.id !== event.id)));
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
      // Storage full or blocked: the event is on its way anyway, it just will not be repeated.
    }
  }
}
