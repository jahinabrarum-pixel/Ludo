class SoundEngine {
  private ctx: AudioContext | null = null;
  private soundEnabled = true;
  private musicEnabled = false;
  private musicOscillators: OscillatorNode[] = [];
  private musicGain: GainNode | null = null;

  private unlockAttached = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.ctx = new Ctx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      if (!this.unlockAttached) {
        this.unlockAttached = true;
        const unlock = () => {
          if (this.ctx && this.ctx.state === 'suspended') {
            void this.ctx.resume().catch(() => {});
          }
          window.removeEventListener('pointerdown', unlock);
          window.removeEventListener('keydown', unlock);
          this.unlockAttached = false;
        };
        window.addEventListener('pointerdown', unlock, { passive: true });
        window.addEventListener('keydown', unlock, { passive: true });
      }
    }
    return this.ctx;
  }

  public setSoundEnabled(enabled: boolean) {
    this.soundEnabled = enabled;
  }

  public setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled;
    if (enabled) {
      this.startAmbientMusic();
    } else {
      this.stopAmbientMusic();
    }
  }

  private startAmbientMusic() {
    const ctx = this.ensureContext();
    if (!ctx || this.musicOscillators.length > 0) return;

    const master = ctx.createGain();
    master.gain.value = 0.028;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;

    master.connect(filter);
    filter.connect(ctx.destination);
    this.musicGain = master;

    // Warm Dmaj9 salon chord drone
    const freqs = [146.83, 220.0, 277.18, 329.63];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      osc.connect(master);
      osc.start();
      this.musicOscillators.push(osc);
    }
  }

  private stopAmbientMusic() {
    for (const osc of this.musicOscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    this.musicOscillators = [];
    if (this.musicGain) {
      this.musicGain.disconnect();
      this.musicGain = null;
    }
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.08, delay = 0) {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playUiClick() {
    this.tone(520, 0.045, 'triangle', 0.035);
  }

  public playDiceRoll() {
    if (!this.soundEnabled) return;
    const taps = [0, 0.055, 0.115, 0.18, 0.25];
    taps.forEach((d, idx) => {
      this.tone(240 + idx * 35 + Math.random() * 40, 0.04, 'triangle', 0.06, d);
    });
  }

  public playTokenMove() {
    this.tone(440, 0.08, 'sine', 0.07, 0);
    this.tone(587.33, 0.1, 'sine', 0.055, 0.05);
  }

  public playCapture() {
    this.tone(330, 0.12, 'sawtooth', 0.06, 0);
    this.tone(247, 0.2, 'triangle', 0.08, 0.08);
    this.tone(494, 0.18, 'sine', 0.07, 0.16);
  }

  public playHomeFinish() {
    this.tone(523.25, 0.12, 'sine', 0.07, 0);
    this.tone(659.25, 0.14, 'sine', 0.07, 0.08);
    this.tone(783.99, 0.22, 'sine', 0.08, 0.16);
  }

  public playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.tone(n, 0.35, 'triangle', 0.09, idx * 0.11);
    });
  }

  public playChatPing() {
    this.tone(880, 0.07, 'sine', 0.03, 0);
    this.tone(1174.66, 0.09, 'sine', 0.025, 0.05);
  }
}

export const soundEngine = new SoundEngine();
