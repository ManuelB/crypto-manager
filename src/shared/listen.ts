import { matchFilters, type Filter } from 'nostr-tools/filter';
import { verifyEvent, type Event } from 'nostr-tools/pure';

const RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/**
 * Subscribes to public events on several relays and stays connected, so changes arrive at once.
 * Small on purpose, because it is part of the SDK. Returns a function that ends it.
 */
export function listen(relays: readonly string[], filters: Filter[], onEvent: (event: Event) => void, onReady: () => void): () => void {
  const sockets = new Set<WebSocket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const seen = new Set<string>();
  let ended = false;

  function open(relay: string, retry: number): void {
    let socket: WebSocket;
    try {
      socket = new WebSocket(relay);
    } catch {
      return;
    }
    sockets.add(socket);
    socket.onopen = () => socket.send(JSON.stringify(['REQ', 'listen', ...filters]));
    socket.onmessage = ({ data }) => {
      if (ended) return;
      try {
        const [type, , event] = JSON.parse(String(data));
        if (type === 'EOSE') {
          retry = RETRY_MS;
          onReady();
        } else if (type === 'EVENT' && !seen.has(event.id) && matchFilters(filters, event) && verifyEvent(event)) {
          seen.add(event.id);
          onEvent(event);
        }
      } catch {
        // An unintelligible message is ignored.
      }
    };
    socket.onclose = () => {
      sockets.delete(socket);
      if (ended) return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        open(relay, Math.min(retry * 2, MAX_RETRY_MS));
      }, retry);
      timers.add(timer);
    };
  }
  relays.forEach((relay) => open(relay, RETRY_MS));

  return () => {
    ended = true;
    timers.forEach(clearTimeout);
    sockets.forEach((socket) => socket.close());
  };
}
