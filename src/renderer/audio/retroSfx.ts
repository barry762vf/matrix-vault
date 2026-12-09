// Sculpted Tactile Studio UI Audio Engine (100% offline WebAudio, zero harsh square-wave beeps)

class StudioSfxEngine {
  private ctx: AudioContext | null = null;
  public enabled = false;

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playFilteredVoice(opts: {
    freq: number;
    endFreq?: number;
    durationSec: number;
    type?: OscillatorType;
    gainPeak: number;
    cutoffHz?: number;
    offsetSec?: number;
    attackSec?: number;
  }): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + (opts.offsetSec ?? 0);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, now);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(opts.endFreq, now + opts.durationSec);
    }

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.cutoffHz ?? 1800, now);
    filter.Q.setValueAtTime(0.8, now);

    const attack = opts.attackSec ?? 0.005;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(opts.gainPeak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + opts.durationSec + 0.025);
  }

  /** Subtle tactile micro-tick for tabs, buttons & menus */
  public click(): void {
    this.playFilteredVoice({
      freq: 520,
      endFreq: 310,
      durationSec: 0.028,
      type: 'triangle',
      gainPeak: 0.022,
      cutoffHz: 1400,
      attackSec: 0.002,
    });
  }

  /** Soft glass-harmonic chord on vault unlock */
  public unlock(): void {
    this.playFilteredVoice({ freq: 392.0, durationSec: 0.24, type: 'sine', gainPeak: 0.026, cutoffHz: 1500, offsetSec: 0 });
    this.playFilteredVoice({ freq: 523.25, durationSec: 0.26, type: 'sine', gainPeak: 0.026, cutoffHz: 1800, offsetSec: 0.055 });
    this.playFilteredVoice({ freq: 659.25, durationSec: 0.32, type: 'triangle', gainPeak: 0.022, cutoffHz: 2100, offsetSec: 0.11 });
  }

  /** Damped studio seal thud on vault lock */
  public lock(): void {
    this.playFilteredVoice({
      freq: 290,
      endFreq: 135,
      durationSec: 0.14,
      type: 'sine',
      gainPeak: 0.032,
      cutoffHz: 700,
      attackSec: 0.004,
    });
  }

  /** Soft muted double-pulse for validation or errors */
  public error(): void {
    this.playFilteredVoice({
      freq: 210,
      endFreq: 165,
      durationSec: 0.09,
      type: 'triangle',
      gainPeak: 0.026,
      cutoffHz: 620,
      offsetSec: 0,
    });
    this.playFilteredVoice({
      freq: 175,
      endFreq: 138,
      durationSec: 0.12,
      type: 'triangle',
      gainPeak: 0.024,
      cutoffHz: 560,
      offsetSec: 0.095,
    });
  }

  /** Airy page turn whisper */
  public pageFlip(): void {
    this.playFilteredVoice({
      freq: 460,
      endFreq: 690,
      durationSec: 0.045,
      type: 'sine',
      gainPeak: 0.016,
      cutoffHz: 1200,
    });
  }

  /** Crisp magnetic snap for clipboard copy */
  public clipSnap(): void {
    this.playFilteredVoice({
      freq: 740,
      endFreq: 980,
      durationSec: 0.042,
      type: 'sine',
      gainPeak: 0.02,
      cutoffHz: 2200,
      attackSec: 0.003,
    });
  }

  /** Warm marimba-like two-note confirmation for creating/saving items */
  public success(): void {
    this.playFilteredVoice({
      freq: 523.25,
      durationSec: 0.09,
      type: 'sine',
      gainPeak: 0.024,
      cutoffHz: 1900,
      offsetSec: 0,
    });
    this.playFilteredVoice({
      freq: 783.99,
      durationSec: 0.16,
      type: 'sine',
      gainPeak: 0.026,
      cutoffHz: 2200,
      offsetSec: 0.065,
    });
  }

  /** Close AudioContext on vault lock to release OS audio resources */
  public release(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const retroSfx = new StudioSfxEngine();
