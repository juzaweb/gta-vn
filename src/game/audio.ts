export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private engineGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private rainGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainActive = false;
  private turboGain: GainNode | null = null;
  private turboSource: AudioBufferSourceNode | null = null;
  private turboFilter: BiquadFilterNode | null = null;
  private enabled = true;

  ensure(): void {
    if (!this.enabled) return;
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.42;
    master.connect(ctx.destination);
    this.master = master;

    const length = Math.floor(ctx.sampleRate * 2.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 55;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 430;
    filter.Q.value = 5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc.start();
    this.engineOsc = osc;
    this.engineFilter = filter;
    this.engineGain = gain;

    const sirenOsc = ctx.createOscillator();
    sirenOsc.type = 'triangle';
    sirenOsc.frequency.value = 660;
    const sirenFilter = ctx.createBiquadFilter();
    sirenFilter.type = 'lowpass';
    sirenFilter.frequency.value = 1400;
    const sirenGain = ctx.createGain();
    sirenGain.gain.value = 0;
    sirenOsc.connect(sirenFilter);
    sirenFilter.connect(sirenGain);
    sirenGain.connect(master);
    sirenOsc.start();
    this.sirenOsc = sirenOsc;
    this.sirenGain = sirenGain;

    const rainSource = ctx.createBufferSource();
    rainSource.buffer = buffer;
    rainSource.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 1100;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainSource.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    rainSource.start();
    this.rainSource = rainSource;
    this.rainGain = rainGain;

    const turboSource = ctx.createBufferSource();
    turboSource.buffer = buffer;
    turboSource.loop = true;
    const turboFilter = ctx.createBiquadFilter();
    turboFilter.type = 'bandpass';
    turboFilter.frequency.value = 2400;
    turboFilter.Q.value = 2.4;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turboSource.connect(turboFilter);
    turboFilter.connect(turboGain);
    turboGain.connect(master);
    turboSource.start();
    this.turboSource = turboSource;
    this.turboFilter = turboFilter;
    this.turboGain = turboGain;

    void ctx.resume();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.master) this.master.gain.value = enabled ? 0.42 : 0;
  }

  private noiseBurst(
    duration: number,
    frequency: number,
    q: number,
    volume: number,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    source.start(now);
    source.stop(now + duration + 0.02);
  }

  private tone(
    frequency: number,
    endFrequency: number,
    duration: number,
    volume: number,
    type: OscillatorType = 'sine',
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  shoot(weaponIndex: number, volume = 1): void {
    if (!this.ctx || !this.master) return;
    if (weaponIndex === 2) {
      // Shotgun boom
      this.noiseBurst(0.24, 650, 0.7, volume * 0.8, 'lowpass');
      this.tone(130, 38, 0.2, volume * 0.28, 'sawtooth');
      return;
    }
    if (weaponIndex === 3) {
      // Rifle punch
      this.noiseBurst(0.11, 1750, 1.0, volume * 0.62);
      this.tone(240, 62, 0.14, volume * 0.18, 'sawtooth');
      return;
    }
    this.noiseBurst(weaponIndex === 1 ? 0.085 : 0.15, weaponIndex === 1 ? 2100 : 1200, 0.9, volume * 0.5);
    this.tone(weaponIndex === 1 ? 220 : 170, 55, 0.13, volume * 0.14, 'square');
  }

  cash(): void {
    this.tone(880, 1320, 0.09, 0.14, 'triangle');
    window.setTimeout(() => this.tone(1320, 1760, 0.12, 0.12, 'triangle'), 70);
  }

  spray(): void {
    this.noiseBurst(0.45, 2400, 1.4, 0.24, 'bandpass');
  }

  alarm(): void {
    this.tone(760, 920, 0.16, 0.12, 'square');
    window.setTimeout(() => this.tone(920, 760, 0.16, 0.12, 'square'), 180);
  }

  checkpoint(): void {
    this.tone(988, 1318, 0.09, 0.16, 'triangle');
  }

  eventFanfare(): void {
    this.tone(523, 659, 0.1, 0.14, 'triangle');
    window.setTimeout(() => this.tone(659, 784, 0.11, 0.14, 'triangle'), 95);
    window.setTimeout(() => this.tone(784, 1046, 0.18, 0.15, 'triangle'), 190);
  }

  hitMarker(): void {
    this.tone(1180, 900, 0.055, 0.13, 'triangle');
  }

  hurt(): void {
    this.tone(220, 90, 0.22, 0.16, 'sawtooth');
  }

  death(): void {
    this.tone(260, 60, 0.9, 0.22, 'sawtooth');
  }

  reload(): void {
    this.noiseBurst(0.05, 1600, 1.4, 0.2);
    window.setTimeout(() => this.noiseBurst(0.06, 900, 1.1, 0.18), 220);
  }

  vehicleEnter(): void {
    this.tone(120, 200, 0.12, 0.1, 'square');
  }

  explosion(volume = 1): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(0.75, 360, 0.7, volume * 0.85, 'lowpass');
    this.tone(110, 28, 0.55, volume * 0.42, 'sawtooth');
  }

  crash(volume = 0.5): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(0.18, 520, 1.0, volume * 0.45, 'lowpass');
  }

  engine(speed: number, maxSpeed: number, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.engineOsc || !this.engineGain || !this.engineFilter) return;
    const ratio = Math.min(1, Math.abs(speed) / Math.max(1, maxSpeed));
    const now = ctx.currentTime;
    const targetGain = active && this.enabled ? 0.03 + ratio * 0.06 : 0;
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.12);
    this.engineOsc.frequency.setTargetAtTime(48 + ratio * 95, now, 0.12);
    this.engineFilter.frequency.setTargetAtTime(320 + ratio * 900, now, 0.15);
  }

  siren(active: boolean, distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sirenOsc || !this.sirenGain) return;
    const now = ctx.currentTime;
    const atten = active && this.enabled && distance < 85 ? Math.max(0, 1 - distance / 85) : 0;
    this.sirenGain.gain.setTargetAtTime(atten * 0.085, now, 0.08);
    if (atten > 0) {
      const freq = 640 + Math.sin(now * 5.4) * 210;
      this.sirenOsc.frequency.setTargetAtTime(freq, now, 0.04);
    }
  }

  rain(active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.rainGain) return;
    if (this.rainActive === active) return;
    this.rainActive = active;
    const target = active && this.enabled ? 0.075 : 0;
    this.rainGain.gain.setTargetAtTime(target, ctx.currentTime, 0.6);
  }

  /** Looping turbo hiss that rises with speed while the nitro bottle is open. */
  turbo(active: boolean, speedRatio = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.turboGain || !this.turboFilter) return;
    const now = ctx.currentTime;
    const ratio = Math.min(1, Math.max(0, speedRatio));
    const target = active && this.enabled ? 0.07 + ratio * 0.11 : 0;
    this.turboGain.gain.setTargetAtTime(target, now, 0.09);
    if (active) {
      this.turboFilter.frequency.setTargetAtTime(1900 + ratio * 2600, now, 0.1);
    }
  }

  thunder(): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(2.2, 120, 0.6, 0.55, 'lowpass');
    this.tone(52, 20, 1.8, 0.22, 'sawtooth');
  }

  dispose(): void {
    this.engineOsc?.stop();
    this.sirenOsc?.stop();
    for (const source of [this.rainSource, this.turboSource]) {
      try {
        source?.stop();
      } catch {
        /* already stopped */
      }
    }
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.engineGain = null;
    this.engineOsc = null;
    this.engineFilter = null;
    this.sirenGain = null;
    this.sirenOsc = null;
    this.rainGain = null;
    this.rainSource = null;
    this.rainActive = false;
    this.turboGain = null;
    this.turboSource = null;
    this.turboFilter = null;
  }
}
