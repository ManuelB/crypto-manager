/**
 * Turns recordings into text, but only where the browser does that on the device. Other recognition sends the sound to
 * a company, and these are voices of children. https://webaudio.github.io/web-speech-api/#dom-speechrecognition-processlocally
 */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start(track: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}
interface Options {
  langs: string[];
  processLocally: true;
}
interface RecognitionClass {
  new (): Recognition;
  prototype: Recognition;
  available?(options: Options): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  install?(options: Options): Promise<boolean>;
}

const Speech = (globalThis as { SpeechRecognition?: RecognitionClass }).SpeechRecognition;
const supported = Speech && 'processLocally' in Speech.prototype && Speech.available && Speech.install ? Speech : null;
const MAX_SECONDS = 600;
/** The last words arrive a moment after the sound. */
const REST_MS = 2_500;

const options = (lang: string): Options => ({ langs: [lang], processLocally: true });
export const speechLang = (lang: unknown): string => (/^de\b/i.test(String(lang)) ? 'de-DE' : 'en-US');

/** Whether the browser can do it for this language: at once, after downloading a language pack, or not at all */
export async function speechState(lang: string): Promise<'ready' | 'download' | 'none'> {
  const state = await supported?.available!(options(lang)).catch(() => null);
  return state === 'available' ? 'ready' : state === 'downloadable' || state === 'downloading' ? 'download' : 'none';
}

/** Takes as long as the recording. Downloads the language pack if necessary, so this has to follow a click. */
export async function transcribe(recording: Blob, lang: string, onText: (text: string) => void): Promise<string> {
  if (!supported) throw new Error('This browser cannot turn speech into text on this device.');
  if (await speechState(lang) !== 'ready' && !await supported.install!(options(lang))) throw new Error('The language pack could not be downloaded.');
  const url = URL.createObjectURL(recording);
  const context = new AudioContext();
  const player = new Audio(url);
  const recognition = new supported();
  try {
    const out = context.createMediaStreamDestination();
    context.createMediaElementSource(player).connect(out); // goes to the recognition instead of the loudspeaker
    return await new Promise<string>((done, fail) => {
      let text = '';
      const finish = () => setTimeout(() => recognition.stop(), REST_MS);
      const limit = setTimeout(finish, MAX_SECONDS * 1000);
      Object.assign(recognition, { lang, continuous: true, interimResults: true, processLocally: true });
      recognition.onresult = ({ results }) => {
        text = Array.from(results, (r) => r[0]!.transcript.trim()).join(' ');
        onText(text);
      };
      recognition.onend = () => { clearTimeout(limit); done(text); };
      recognition.onerror = ({ error }) => { clearTimeout(limit); if (error === 'no-speech') done(text); else fail(new Error(`The browser could not turn the recording into text (${error}).`)); };
      recognition.onstart = () => void player.play().catch(fail);
      player.onended = finish;
      player.onerror = () => { clearTimeout(limit); fail(new Error('The recording cannot be played.')); };
      recognition.start(out.stream.getAudioTracks()[0]!);
    });
  } finally {
    recognition.abort();
    player.pause();
    void context.close();
    URL.revokeObjectURL(url);
  }
}
