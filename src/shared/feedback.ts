import { cleanEvent, MAX_FIELDS, MAX_TEXT, type TrackEvent, type Value } from './protocol';

/**
 * Feedback of players: text, a recording or both. It travels in the same sealed packets as the statistics, in a field
 * `fb` next to the events, see docs/adr/0013-feedback.md. The first packet holds the text, one more follows for every
 * part of the recording.
 *
 * Managers from before that ignore `fb`. For them, the first packet repeats the text as events, and the others hold
 * an event that adds nothing to any report, because a packet without events would be thrown away.
 */
export const MAX_FEEDBACK_TEXT = 1000;
/**
 * Encoded as Base64 twice, a part comes to 55 KB. Relays often refuse events above 64 KB. NIP-44 pads to steps of 8 KB here, so
 * the next larger size would already be too much.
 */
export const PART_BYTES = 29_700;
export const MAX_PARTS = 32;
export const MAX_RECORDING_BYTES = PART_BYTES * MAX_PARTS;
const MAX_SECONDS = 600;

/** What browsers record, and the ending of the file. Nothing else gets through. */
export const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' } as const;
export type AudioType = keyof typeof AUDIO_TYPES;

export interface Recording {
  type: AudioType;
  seconds: number;
  bytes: number;
  parts: number;
}

export interface Head {
  /** Random, the same in all packets of one feedback */
  id: string;
  text: string;
  audio?: Recording;
}

export interface Part {
  id: string;
  /** 0, 1, … */
  part: number;
  /** Base64 */
  data: string;
}

export type Piece = Head | Part;
export const isHead = (piece: Piece): piece is Head => 'text' in piece;

/** Names of the events that show the feedback in managers from before `fb` */
export const FEEDBACK_EVENT = 'feedback';
export const CONTEXT_EVENT = 'feedback_context';
const idle = (t: number): TrackEvent => ({ n: 'active', t, d: { seconds: 0 } });

const ID = /^[0-9a-f]{16,32}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Like cleanText, but longer and with line breaks */
export function cleanFeedback(text: string): string {
  const lines = text.slice(0, 4 * MAX_FEEDBACK_TEXT).replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n').replace(/\t/g, ' ').replace(/[^\P{C}\n]/gu, '').replace(/\n{3,}/g, '\n\n').trim();
  return [...lines].slice(0, MAX_FEEDBACK_TEXT).join('');
}

const count = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const audioTypeOf = (type: unknown): AudioType | null => {
  const plain = String(type).split(';')[0]!.trim().toLowerCase();
  return Object.hasOwn(AUDIO_TYPES, plain) ? (plain as AudioType) : null;
};

function cleanRecording(v: unknown): Recording | null {
  if (!isObject(v)) return null;
  const { type, seconds, bytes, parts } = v;
  if (typeof type !== 'string' || !Object.hasOwn(AUDIO_TYPES, type)) return null;
  if (!count(bytes, MAX_RECORDING_BYTES) || !count(parts, MAX_PARTS) || parts === 0 || bytes < parts) return null;
  if (typeof seconds !== 'number' || !(seconds >= 0 && seconds <= MAX_SECONDS)) return null;
  return { type: type as AudioType, seconds: Math.round(seconds), bytes, parts };
}

/** Anyone can send packets, so every field is checked. */
export function cleanPiece(v: unknown): Piece | null {
  if (!isObject(v) || typeof v.id !== 'string' || !ID.test(v.id)) return null;
  const { id, part, data } = v;
  if (data !== undefined) {
    if (typeof data !== 'string' || data.length > (PART_BYTES / 3) * 4 || !BASE64.test(data) || !count(part, MAX_PARTS - 1)) return null;
    return { id, part, data };
  }
  const text = typeof v.text === 'string' ? cleanFeedback(v.text) : '';
  const audio = cleanRecording(v.audio);
  return text || audio ? { id, text, ...(audio ? { audio } : {}) } : null;
}

/** Cuts a text at spaces into pieces that fit into the field of an event. */
export function wrap(text: string, width = MAX_TEXT): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length <= width) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (line.length + char.length > width) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  return line ? [...lines, line] : lines;
}

/** One field is left for the length of the recording. */
const LINES = MAX_FIELDS - 1;

function readable(text: string, audio: Recording | undefined, t: number): TrackEvent[] {
  const lines = wrap(text).map((line, i): [string, Value] => [`text${i + 1}`, line]);
  const events: TrackEvent[] = [];
  for (let i = 0; i === 0 || i < lines.length; i += LINES) {
    events.push({ n: FEEDBACK_EVENT, t, d: { ...(i === 0 && audio ? { recording_seconds: audio.seconds } : {}), ...Object.fromEntries(lines.slice(i, i + LINES)) } });
  }
  return events;
}

export interface NewFeedback {
  id: string;
  text: string;
  recording: { type: AudioType; seconds: number; bytes: Uint8Array } | null;
  context: Record<string, Value>;
}

/** The content of all packets of one feedback, the text first */
export function piecesOf({ id, text, recording, context }: NewFeedback, t: number): { ev: TrackEvent[]; fb: Piece }[] {
  const parts: Part[] = [];
  const bytes = recording?.bytes ?? new Uint8Array();
  for (let at = 0; at < bytes.length; at += PART_BYTES) parts.push({ id, part: parts.length, data: toBase64(bytes.subarray(at, at + PART_BYTES)) });
  const audio = recording ? { type: recording.type, seconds: Math.round(recording.seconds), bytes: bytes.length, parts: parts.length } : undefined;
  const head = cleanPiece({ id, text, audio });
  if (!head || (audio && !(head as Head).audio)) throw new Error('feedback: a text, or a recording of the allowed type and size');
  const about = cleanEvent({ n: CONTEXT_EVENT, t, d: context });
  return [
    { ev: [...readable((head as Head).text, audio, t), ...(about && Object.keys(about.d).length > 0 ? [about] : [])], fb: head },
    ...parts.map((fb) => ({ ev: [idle(t)], fb })),
  ];
}

/** Whether a packet could belong to a feedback, judging only by what managers from before `fb` have kept of it */
export const looksLikeFeedback = (events: readonly TrackEvent[]): boolean =>
  events.some((e) => e.n === FEEDBACK_EVENT) || (events.length === 1 && events[0]!.n === 'active' && events[0]!.d.seconds === 0);

const START: Record<AudioType, (b: Uint8Array) => boolean> = {
  'audio/webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  'audio/mp4': (b) => String.fromCharCode(...b.subarray(4, 8)) === 'ftyp',
  'audio/ogg': (b) => String.fromCharCode(...b.subarray(0, 4)) === 'OggS',
};

/** Puts a recording together again. Gives null if anything is missing or if it is not the kind of file it claims to be. */
export function joinRecording(audio: Recording, parts: readonly (string | undefined)[]): Uint8Array<ArrayBuffer> | null {
  const out = new Uint8Array(audio.bytes);
  let at = 0;
  for (let i = 0; i < audio.parts; i++) {
    const data = parts[i];
    if (!data) return null;
    let bytes: string;
    try {
      bytes = atob(data);
    } catch {
      return null;
    }
    if (at + bytes.length > out.length) return null;
    for (let k = 0; k < bytes.length; k++) out[at++] = bytes.charCodeAt(k);
  }
  return at === out.length && START[audio.type](out) ? out : null;
}

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
