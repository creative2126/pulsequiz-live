let sharedAudioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone({
  freq = 440,
  endFreq = null,
  duration = 0.14,
  type = 'sine',
  gainPeak = 0.08,
  delay = 0,
}) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const startAt = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, endFreq),
      startAt + duration
    );
  }

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

/** Subtle futuristic space chime when a student joins orbit */
export function playJoinChime(muted = false) {
  if (muted) return;
  playTone({ freq: 587.33, duration: 0.12, type: 'sine', gainPeak: 0.05 });
  playTone({
    freq: 880,
    duration: 0.18,
    type: 'triangle',
    gainPeak: 0.05,
    delay: 0.07,
  });
}

/** Crisp countdown tick for the final 5 seconds */
export function playCountdownTick(secondsLeft, muted = false) {
  if (muted) return;
  const freq = secondsLeft <= 1 ? 1046.5 : 740;
  playTone({
    freq,
    endFreq: freq * 0.85,
    duration: 0.09,
    type: 'triangle',
    gainPeak: 0.06,
  });
}

/** Soft harmonic reveal ping when answer is shown */
export function playRevealTone(muted = false) {
  if (muted) return;
  playTone({ freq: 523.25, duration: 0.16, type: 'sine', gainPeak: 0.06 });
  playTone({
    freq: 783.99,
    duration: 0.24,
    type: 'sine',
    gainPeak: 0.06,
    delay: 0.08,
  });
}

/** Celebratory cosmic synth chord on leaderboard / final podium reveal */
export function playLeaderboardChord(muted = false) {
  if (muted) return;
  const notes = [523.25, 659.25, 783.99, 987.77]; // Cmaj7 arpeggio
  notes.forEach((freq, idx) => {
    playTone({
      freq,
      duration: 0.45,
      type: idx % 2 === 0 ? 'triangle' : 'sine',
      gainPeak: 0.055,
      delay: idx * 0.065,
    });
  });
}
