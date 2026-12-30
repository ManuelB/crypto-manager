// Small in-memory Nostr relay for development and tests. Not meant for production.
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { matchFilters } from 'nostr-tools/filter';
import { verifyEvent } from 'nostr-tools/pure';

export function startRelay(port = 7447) {
  const events = new Map();
  const server = new WebSocketServer({ port, host: '127.0.0.1' });
  const replaceable = (e) => e.kind >= 30000 && e.kind < 40000;
  const slot = (e) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}`;

  server.on('connection', (socket) => {
    const send = (...message) => socket.send(JSON.stringify(message));
    socket.on('message', (data) => {
      const [type, ...rest] = JSON.parse(String(data));
      if (type === 'EVENT') {
        const [event] = rest;
        if (!verifyEvent(event)) return send('OK', event.id, false, 'invalid: bad signature');
        const key = replaceable(event) ? slot(event) : event.id;
        const old = events.get(key);
        if (!old || old.created_at <= event.created_at) events.set(key, event);
        send('OK', event.id, true, '');
      } else if (type === 'REQ') {
        const [id, ...filters] = rest;
        const limit = Math.min(500, ...filters.map((f) => f.limit ?? 500));
        [...events.values()].filter((e) => matchFilters(filters, e)).sort((a, b) => b.created_at - a.created_at)
          .slice(0, limit).forEach((e) => send('EVENT', id, e));
        send('EOSE', id);
      }
    });
  });
  return { events, close: () => new Promise((done) => { server.clients.forEach((c) => c.terminate()); server.close(done); }) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  startRelay();
  console.log('Relay running at ws://localhost:7447');
}
