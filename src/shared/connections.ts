import { matchFilters, type Filter } from 'nostr-tools/filter';
import { verifyEvent, type Event } from 'nostr-tools/pure';
import { inOrder, isLimited, nextTry, refused, works } from './relayList';

const IDLE_MS = 60_000;
const CONNECT_MS = 10_000;
/** A relay that connects late, or takes the place of another one, still gets what was sent this recently. */
const REPEAT_MS = 30_000;
/** Closing sooner than this counts as a refusal. */
const STABLE_MS = 5_000;

interface Subscription {
  filters: Filter[];
  seen: Set<string>;
  onEvent(event: Event): void;
  onReady(): void;
}

interface Outgoing {
  event: Event;
  at: number;
  accepted: boolean;
  onAccepted(): void;
}

/**
 * One connection per relay for everything a page sends and reads, because relays count connections. As many relays
 * as listed are in use at a time. If one refuses, the next one takes over, see relayList.ts.
 */
export class Connections {
  private readonly sockets = new Map<string, WebSocket>();
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly outgoing = new Map<string, Outgoing>();
  private lastSent = 0;
  /** Close as soon as everything has been delivered, without waiting for more. */
  private closing = false;
  private count = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly relays: readonly string[]) {}

  /** Sends an event to all relays in use. `onAccepted` is called once, by the first relay that takes it. */
  send(event: Event, onAccepted: () => void): void {
    this.lastSent = Date.now();
    this.closing = false;
    for (const [id, o] of this.outgoing) if (o.accepted && o.at < Date.now() - REPEAT_MS) this.outgoing.delete(id);
    this.outgoing.set(event.id, { event, at: Date.now(), accepted: false, onAccepted });
    this.broadcast(['EVENT', event]);
    this.update();
  }

  /** Stops sending these events. The connections are closed once others have been delivered and nobody reads any more. */
  drop(ids: string[]): void {
    ids.forEach((id) => this.outgoing.delete(id));
    this.closing = true;
    this.closeIfDone();
  }

  private closeIfDone(): void {
    if (!this.closing || [...this.outgoing.values()].some((o) => !o.accepted)) return;
    this.lastSent = 0;
    this.update();
  }

  /** Reports stored and new events, each only once and with a valid signature. `onReady`: a relay has sent all it had stored. */
  subscribe(filters: Filter[], onEvent: (event: Event) => void, onReady: () => void): () => void {
    const id = `s${++this.count}`;
    this.subscriptions.set(id, { filters, seen: new Set(), onEvent, onReady });
    this.broadcast(['REQ', id, ...filters]);
    this.update();
    return () => {
      if (!this.subscriptions.delete(id)) return;
      this.broadcast(['CLOSE', id]);
      this.update();
    };
  }

  private broadcast(message: unknown[]): void {
    const text = JSON.stringify(message);
    for (const socket of this.sockets.values()) if (socket.readyState === WebSocket.OPEN) socket.send(text);
  }

  /** Opens what is missing and closes what is no longer needed. */
  private update(): void {
    clearTimeout(this.timer);
    const idleIn = this.lastSent + IDLE_MS - Date.now();
    if (this.subscriptions.size === 0 && idleIn <= 0) {
      const open = [...this.sockets.values()];
      this.sockets.clear();
      open.forEach((socket) => socket.close());
      return;
    }
    for (const relay of inOrder(this.relays)) {
      if (this.sockets.size >= this.relays.length) break;
      if (!this.sockets.has(relay)) this.open(relay);
    }
    const waits = [...(this.subscriptions.size === 0 ? [idleIn] : []), ...(this.sockets.size < this.relays.length ? [nextTry(this.relays, new Set(this.sockets.keys()))] : [])];
    if (waits.length > 0) this.timer = setTimeout(() => this.update(), Math.min(...waits));
  }

  private open(relay: string): void {
    let socket: WebSocket;
    try {
      socket = new WebSocket(relay);
    } catch {
      return refused(relay);
    }
    this.sockets.set(relay, socket);
    let openedAt = Infinity;
    socket.onopen = () => {
      openedAt = Date.now();
      for (const [id, { filters }] of this.subscriptions) socket.send(JSON.stringify(['REQ', id, ...filters]));
      for (const { event, at, accepted } of this.outgoing.values()) {
        if (!accepted || at > Date.now() - REPEAT_MS) socket.send(JSON.stringify(['EVENT', event]));
      }
    };
    /** Nothing happens if this connection has already been given up. */
    const giveUp = (refusal: boolean) => {
      if (this.sockets.get(relay) !== socket) return;
      this.sockets.delete(relay);
      if (refusal) refused(relay);
      socket.close();
      this.update();
    };
    const giveUpUnopened = () => { if (openedAt === Infinity) giveUp(true); };
    setTimeout(giveUpUnopened, CONNECT_MS);
    socket.onerror = giveUpUnopened;
    socket.onclose = () => {
      const stable = Date.now() - openedAt > STABLE_MS;
      if (stable) works(relay);
      giveUp(!stable);
    };
    socket.onmessage = ({ data }) => {
      if (this.sockets.get(relay) !== socket) return;
      try {
        if (this.receive(JSON.parse(String(data)))) giveUp(true);
      } catch {
        // An unintelligible message is ignored.
      }
    };
  }

  /** Returns whether the relay wants less traffic. */
  private receive([type, id, ...rest]: [string, string, ...unknown[]]): boolean {
    const subscription = this.subscriptions.get(id);
    if (type === 'EVENT' && subscription) {
      const event = rest[0] as Event;
      if (subscription.seen.has(event.id) || !matchFilters(subscription.filters, event) || !verifyEvent(event)) return false;
      subscription.seen.add(event.id);
      subscription.onEvent(event);
    } else if (type === 'EOSE') {
      subscription?.onReady();
    } else if (type === 'OK') {
      const [accepted, reason] = rest;
      const sent = this.outgoing.get(id);
      if (accepted !== true) return isLimited(reason);
      if (!sent || sent.accepted) return false;
      sent.accepted = true;
      sent.onAccepted();
      this.closeIfDone();
    } else if (type === 'NOTICE') {
      return isLimited(id);
    } else if (type === 'CLOSED') {
      return isLimited(rest[0]);
    }
    return false;
  }
}

const shared = new Map<string, Connections>();
/** The same connections for everyone in this page who uses the same relays */
export function connectionsTo(relays: readonly string[]): Connections {
  const key = relays.join(' ');
  let connections = shared.get(key);
  if (!connections) shared.set(key, (connections = new Connections(relays)));
  return connections;
}
