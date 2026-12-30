import { verifyEvent, type Event } from 'nostr-tools/pure';
import { TRACK_KIND } from '../../shared/protocol';
import type { Bytes } from '../identity/keys';

export interface Archive {
  period: string;
  /** Fingerprint of the file in IPFS notation (CIDv1, raw, SHA-256) */
  cid: string;
  events: number;
  file: Blob;
}

/** One line per packet, compressed. The packets stay encrypted, so the file can be stored anywhere. */
export async function createArchive(period: string, events: Event[]): Promise<Archive> {
  const sorted = [...events].sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
  const lines = sorted.map(({ id, pubkey, created_at, kind, tags, content, sig }) =>
    JSON.stringify({ id, pubkey, created_at, kind, tags, content, sig }));
  const file = await pipe(new Blob([lines.join('\n')]), new CompressionStream('gzip'));
  return { period, cid: await cidOf(new Uint8Array(await file.arrayBuffer())), events: events.length, file };
}

export async function readArchive(file: Blob): Promise<Event[]> {
  const text = await (await pipe(file, new DecompressionStream('gzip'))).text();
  return text.split('\n').filter(Boolean).flatMap((line) => {
    try {
      const event = JSON.parse(line) as Event;
      return event.kind === TRACK_KIND && verifyEvent(event) ? [event] : [];
    } catch {
      return [];
    }
  });
}

const pipe = (blob: Blob, through: ReadableWritablePair<Uint8Array, BufferSource>) =>
  new Response(blob.stream().pipeThrough(through) as ReadableStream).blob();

export async function cidOf(bytes: Bytes): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  // Version 1, content "raw", SHA-256, 32 bytes long
  return `b${base32(Uint8Array.of(0x01, 0x55, 0x12, 0x20, ...hash))}`;
}

function base32(bytes: Uint8Array): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  return bits > 0 ? out + alphabet[(buffer << (5 - bits)) & 31] : out;
}

/**
 * Stores the file in IPFS through Pinata. Pinata splits larger files into blocks. The CID then differs from the one
 * by `cidOf`, and it is the only one that finds the file in IPFS.
 */
export async function pinToIpfs({ file, period }: Archive, jwt: string): Promise<string> {
  const body = new FormData();
  body.set('network', 'public');
  body.set('name', archiveName(period));
  body.set('file', file, archiveName(period));
  const response = await fetch('https://uploads.pinata.cloud/v3/files', { method: 'POST', headers: { Authorization: `Bearer ${jwt}` }, body });
  if (!response.ok) throw new Error(`Pinata did not accept the archive (status ${response.status}).`);
  const { data } = await response.json();
  if (typeof data?.cid !== 'string') throw new Error('Pinata returned no CID.');
  return data.cid;
}

export const archiveName = (period: string) => `crypto-manager-${period}.jsonl.gz`;
