// Voice latency budget. Continuous recognition is worth a short duplicate guard: the same
// sentence re-arriving inside this window is the engine, not a second command. The window is
// kept above the fastest plausible human repetition (~3-4 words/sec) so real repeats
// are not swallowed while the engine's duplicate final still is.
export const VOICE_REPEAT_WINDOW_MS = 300;
export function isDuplicateVoiceResult(key, lastKey, now, lastAt) {
  return key === lastKey && now - lastAt < VOICE_REPEAT_WINDOW_MS;
}

// Audio captured before the engine is ready is lost. `end` normally fires after every
// utterance; a short backoff lets the browser release the previous audio session safely.
export const RESTART_DELAY_MS = 180;

// Interim transcripts are only used as a *safe* preview: the UI says "heard …" and the
// command still waits for the final result, so nothing is ever executed twice or half-way.
export const INTERIM_ENABLED = true;
export const INTERIM_MIN_CHARS = 2;
