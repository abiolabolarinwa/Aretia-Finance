/**
 * The sound for a notification, made in the browser with the Web Audio API: no audio file, nothing downloaded. Three sounds
 * to choose from (Settings):
 *   chime  Aretia's own: three quick marimba notes with a soft echo, rising for a price rise, falling for a drop (the default)
 *   bell   the first sound: a pair of bell tones rung twice
 *   soft   one gentle tap, for people who want to be told quietly
 * The direction is in every sound, so the sound alone says which way the price went. Browsers only let a page make sound after
 * the person has touched it once; before that, play() quietly does nothing rather than throwing.
 */
import type { NotificationTone } from '../swings/account/notifications.js';

export interface Note {
  /** Pitch in hertz. */
  freq: number;
  /** Seconds after the sound starts. */
  at: number;
  /** How long the note rings for, in seconds. */
  length: number;
}

/** The notes of one ring, kept as plain data so the pattern can be checked without a sound card. */
export function ringNotes(tone: NotificationTone): Note[] {
  const [first, second] = tone === 'up' ? [784, 1175] : tone === 'down' ? [1175, 784] : [988, 988];
  return [
    { freq: first, at: 0, length: 0.55 },
    { freq: second, at: 0.2, length: 0.75 },
    // The ring repeats once so it is heard over other sounds.
    { freq: first, at: 0.9, length: 0.55 },
    { freq: second, at: 1.1, length: 0.75 },
  ];
}

export type SoundStyle = 'chime' | 'bell' | 'soft';
export const STYLE_KEY = 'aretia-notify-sound';

interface KeyStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

/** The sound chosen on this device, Chime when none was chosen. */
export function loadStyle(s: KeyStore | null): SoundStyle {
  try {
    const v = s?.getItem(STYLE_KEY);
    return v === 'bell' || v === 'soft' || v === 'chime' ? v : 'chime';
  } catch {
    return 'chime';
  }
}

export function saveStyle(s: KeyStore | null, style: SoundStyle): void {
  try {
    s?.setItem(STYLE_KEY, style);
  } catch {
    // not remembered; this visit still uses it
  }
}

/** The notes of each sound. Pure, so the patterns can be checked without a sound card. */
export function soundNotes(style: SoundStyle, tone: NotificationTone): Note[] {
  if (style === 'bell') return ringNotes(tone);
  if (style === 'soft') return [{ freq: tone === 'up' ? 1047 : tone === 'down' ? 784 : 880, at: 0, length: 0.45 }];
  // Chime: C6 E6 G6 up, G6 E6 C6 down, E6 then G6 for anything else.
  const notes = tone === 'up' ? [1047, 1319, 1568] : tone === 'down' ? [1568, 1319, 1047] : [1319, 1568];
  return notes.map((freq, i) => ({ freq, at: i * 0.11, length: i === notes.length - 1 ? 0.9 : 0.5 }));
}

/** The peak loudness: a clear ring, well below the loudest the speakers can do. */
const LEVEL = 0.18;

type AudioContextCtor = typeof AudioContext;

export function createRinger(win: object = window) {
  let ctx: AudioContext | null = null;

  function context(): AudioContext | null {
    if (ctx) return ctx;
    const host = win as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
    const Ctor: AudioContextCtor | undefined = host.AudioContext ?? host.webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
    } catch {
      ctx = null;
    }
    return ctx;
  }

  /** Called from a click or key press: the first one is what lets the browser allow sound later. */
  function unlock(): void {
    const c = context();
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
  }

  async function play(tone: NotificationTone = 'info', style: SoundStyle = 'bell'): Promise<boolean> {
    const c = context();
    if (!c) return false;
    if (c.state === 'suspended') await c.resume().catch(() => undefined);
    // Still suspended: the browser has not yet allowed sound on this page. Say nothing, ring nothing.
    if (c.state !== 'running') return false;
    const t0 = c.currentTime + 0.02;
    if (style !== 'bell') {
      playMallet(c, t0, soundNotes(style, tone), style === 'soft' ? 0.6 : 1);
      return true;
    }
    for (const n of ringNotes(tone)) {
      // A bell: a pure tone and a quieter tone an octave and a bit above, both dying away.
      for (const [mult, gain] of [[1, 1], [2.76, 0.28]] as const) {
        const osc = c.createOscillator();
        const amp = c.createGain();
        osc.type = 'sine';
        osc.frequency.value = n.freq * mult;
        amp.gain.setValueAtTime(0.0001, t0 + n.at);
        amp.gain.exponentialRampToValueAtTime(LEVEL * gain, t0 + n.at + 0.015);
        amp.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.length);
        osc.connect(amp).connect(c.destination);
        osc.start(t0 + n.at);
        osc.stop(t0 + n.at + n.length + 0.05);
      }
    }
    return true;
  }

  return { play, unlock };
}

/**
 * A mallet sound (marimba-like): a warm fundamental, a short bright partial four times higher that gives the strike, all through a
 * gentle low-pass, with a quiet echo for depth. `level` scales it (the soft sound is quieter).
 */
function playMallet(c: AudioContext, t0: number, notes: readonly Note[], level: number): void {
  const out = c.createGain();
  const tone = c.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 5200;
  const echo = c.createDelay(1);
  echo.delayTime.value = 0.17;
  const feedback = c.createGain();
  feedback.gain.value = 0.22;
  const wet = c.createGain();
  wet.gain.value = 0.28;
  tone.connect(out);
  tone.connect(echo);
  echo.connect(feedback).connect(echo);
  echo.connect(wet).connect(out);
  out.connect(c.destination);
  let end = t0;
  const parts: readonly (readonly [number, number, number, OscillatorType])[] = [[1, 1, 1, 'sine'], [4, 0.22, 0, 'sine'], [2, 0.12, 0.6, 'triangle']];
  for (const n of notes) {
    for (const [mult, gain, share, type] of parts) {
      // share 0 means the short strike (80 ms); otherwise a share of the note's length.
      const decay = share === 0 ? 0.08 : n.length * share;
      const osc = c.createOscillator();
      const amp = c.createGain();
      osc.type = type;
      osc.frequency.value = n.freq * mult;
      const start = t0 + n.at;
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.exponentialRampToValueAtTime(LEVEL * level * gain, start + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + decay);
      osc.connect(amp).connect(tone);
      osc.start(start);
      osc.stop(start + decay + 0.05);
      end = Math.max(end, start + decay);
    }
  }
  // The echo dies away on its own; the nodes are let go once it has.
  setTimeout(() => {
    try {
      out.disconnect();
    } catch {
      // already gone
    }
  }, Math.max(0, end - c.currentTime + 1.5) * 1000);
}
