/**
 * 16-bit Arcade Web Audio Synthesizer (SFX + Chiptune BGM)
 */
export class ArcadeAudio {
  private ctx: AudioContext | null = null;
  public muted = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted) {
      this.stopBgm();
    }
    return this.muted;
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume = 0.14,
    delay = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  private playNoise(duration: number, volume = 0.16, filterFreq = 1200, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + duration);
  }

  public whoosh(heavy: boolean): void {
    this.playNoise(heavy ? 0.13 : 0.08, heavy ? 0.12 : 0.08, heavy ? 900 : 1800);
  }

  public hit(heavy: boolean): void {
    if (heavy) {
      this.playTone(170, 38, 0.18, 'sawtooth', 0.24);
      this.playNoise(0.16, 0.26, 700);
    } else {
      this.playTone(260, 75, 0.1, 'square', 0.18);
      this.playNoise(0.09, 0.18, 1400);
    }
  }

  public block(): void {
    this.playTone(620, 420, 0.07, 'square', 0.14);
    this.playTone(940, 680, 0.06, 'triangle', 0.1, 0.02);
  }

  public specialFireball(): void {
    this.playTone(220, 880, 0.18, 'sawtooth', 0.18);
    this.playTone(440, 140, 0.28, 'square', 0.16, 0.08);
    this.playNoise(0.24, 0.18, 1600, 0.06);
  }

  public specialThunder(): void {
    this.playTone(980, 220, 0.14, 'sawtooth', 0.2);
    this.playTone(1320, 320, 0.18, 'square', 0.16, 0.05);
    this.playNoise(0.26, 0.24, 2400, 0.02);
  }

  public specialKamehameha(): void {
    // Rising DBZ charge -> massive continuous beam roar
    this.playTone(180, 960, 0.25, 'sawtooth', 0.16, 0);
    this.playTone(320, 1280, 0.25, 'triangle', 0.14, 0.04);
    this.playTone(160, 90, 0.58, 'sawtooth', 0.24, 0.22);
    this.playNoise(0.55, 0.24, 1500, 0.22);
  }

  public ko(): void {
    this.playTone(220, 45, 0.55, 'sawtooth', 0.28);
    this.playNoise(0.45, 0.28, 500);
    this.playTone(160, 32, 0.65, 'square', 0.2, 0.1);
  }

  public roundStart(): void {
    this.playTone(440, 440, 0.12, 'square', 0.14, 0);
    this.playTone(554, 554, 0.12, 'square', 0.14, 0.14);
    this.playTone(659, 880, 0.26, 'square', 0.16, 0.28);
  }

  public menuMove(): void {
    this.playTone(520, 660, 0.05, 'square', 0.1);
  }

  public menuConfirm(): void {
    this.playTone(523, 523, 0.07, 'square', 0.13, 0);
    this.playTone(784, 1046, 0.14, 'square', 0.14, 0.07);
  }

  public victory(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => {
      this.playTone(n, n, i === 3 ? 0.38 : 0.13, 'square', 0.14, i * 0.14);
    });
  }

  public startBgm(): void {
    if (this.muted || this.bgmTimer !== null) return;
    // Fast 16-bit arcade bass & lead sequence (E minor pentatonic arcade groove)
    const lead = [
      330, 0, 392, 440, 494, 0, 440, 392,
      330, 0, 294, 330, 392, 0, 494, 587,
      659, 0, 587, 494, 440, 0, 392, 330,
      294, 330, 392, 440, 494, 440, 392, 0,
    ];
    const bass = [
      82, 82, 165, 82, 98, 98, 110, 110,
      82, 82, 165, 82, 123, 123, 110, 98,
    ];

    this.bgmStep = 0;
    this.bgmTimer = window.setInterval(() => {
      if (this.muted) return;
      const l = lead[this.bgmStep % lead.length];
      const b = bass[this.bgmStep % bass.length];
      if (l > 0) {
        this.playTone(l, l, 0.11, 'square', 0.042);
      }
      this.playTone(b, b * 0.98, 0.12, 'triangle', 0.065);
      if (this.bgmStep % 4 === 2) {
        this.playNoise(0.04, 0.035, 3200);
      }
      this.bgmStep++;
    }, 135);
  }

  public stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }
}
