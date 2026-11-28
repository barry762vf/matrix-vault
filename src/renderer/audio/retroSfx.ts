// Procedural Web Audio API 8-Bit Retro SFX Synthesizer (100% offline, zero external audio assets)

class RetroSfxEngine {
  private ctx: AudioContext | null = null;
  public enabled = false;

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType = 'square',
    gainPeak = 0.04,
    startOffsetSec = 0,
    endFreq?: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + startOffsetSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public click(): void {
    this.playTone(880, 0.035, 'square', 0.022, 0, 520);
  }

  public unlock(): void {
    this.playTone(330, 0.09, 'square', 0.035, 0);
    this.playTone(440, 0.09, 'square', 0.035, 0.07);
    this.playTone(660, 0.09, 'square', 0.035, 0.14);
    this.playTone(880, 0.18, 'triangle', 0.045, 0.21);
  }

  public lock(): void {
    this.playTone(620, 0.08, 'sawtooth', 0.035, 0, 380);
    this.playTone(360, 0.16, 'sawtooth', 0.035, 0.08, 110);
  }

  public error(): void {
    this.playTone(190, 0.11, 'sawtooth', 0.045, 0, 140);
    this.playTone(150, 0.14, 'sawtooth', 0.045, 0.11, 95);
  }

  public pageFlip(): void {
    this.playTone(540, 0.05, 'triangle', 0.025, 0, 920);
    this.playTone(760, 0.04, 'sine', 0.02, 0.035, 420);
  }

  public clipSnap(): void {
    this.playTone(1120, 0.025, 'square', 0.03, 0, 680);
    this.playTone(640, 0.03, 'square', 0.02, 0.028, 900);
  }

  public success(): void {
    this.playTone(523, 0.07, 'square', 0.03, 0);
    this.playTone(784, 0.12, 'square', 0.03, 0.07);
  }
}

export const retroSfx = new RetroSfxEngine();
