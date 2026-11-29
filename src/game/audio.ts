import { WEAPONS } from '../../shared/config';

export interface RadioChannelInfo {
  name: string;
}

export const RADIO_CHANNELS: readonly RadioChannelInfo[] = [
  { name: 'Tắt Radio' },
  { name: 'Saigon Lo-Fi' },
  { name: 'V-Rock Synth' },
  { name: 'Night Phonk' },
  { name: 'Police Scanner' },
];

const RADIO_VOLUME = 0.5;
const RADIO_BPM = [0, 90, 118, 130, 80];
const LOFI_CHORDS: readonly (readonly number[])[] = [
  [220, 261.63, 329.63],
  [220, 261.63, 349.23],
  [196, 246.94, 293.66],
  [174.61, 220, 261.63],
];
const VROCK_BASS = [55, 55, 65.41, 49, 55, 55, 73.42, 49];
const VROCK_ARP = [440, 523.25, 659.25, 880, 659.25, 523.25, 587.33, 493.88];
const PHONK_BASS = [55, 55, 46.25, 41.2];

/**
 * Client-only procedural car radio. It synthesises four music channels with a
 * lightweight WebAudio step sequencer; nothing here touches the network.
 */
export class CarRadioEngine {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  private readonly noise: AudioBuffer;
  private channel = 0;
  private step = 0;
  private nextStepTime = 0;
  private appliedActive = false;

  constructor(ctx: AudioContext, destination: AudioNode, noise: AudioBuffer) {
    this.ctx = ctx;
    this.noise = noise;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);
  }

  setChannel(channel: number): void {
    const next = Math.max(0, Math.min(RADIO_CHANNELS.length - 1, Math.floor(channel)));
    if (next === this.channel) return;
    this.channel = next;
    this.step = 0;
    this.nextStepTime = 0;
  }

  update(active: boolean): void {
    const now = this.ctx.currentTime;
    if (active !== this.appliedActive) {
      this.appliedActive = active;
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setTargetAtTime(active ? RADIO_VOLUME : 0, now, 0.12);
      this.step = 0;
      this.nextStepTime = 0;
    }
    if (!active || this.channel <= 0) return;
    if (this.nextStepTime < now) this.nextStepTime = now + 0.04;
    const horizon = now + 0.24;
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.channel, this.step, this.nextStepTime);
      this.nextStepTime += 60 / RADIO_BPM[this.channel] / 4;
      this.step += 1;
    }
  }

  private scheduleStep(channel: number, step: number, time: number): void {
    if (channel === 1) this.lofi(step, time);
    else if (channel === 2) this.vrock(step, time);
    else if (channel === 3) this.phonk(step, time);
    else if (channel === 4) this.scanner(step, time);
  }

  private lofi(step: number, time: number): void {
    const inBar = step % 16;
    const chord = LOFI_CHORDS[Math.floor(step / 16) % LOFI_CHORDS.length];
    if (inBar === 0) {
      for (const freq of chord) this.note('triangle', freq, time, 1.5, 0.045, 1800);
      this.note('sine', chord[0] / 2, time, 1.1, 0.09);
    }
    if (inBar === 8) this.note('sine', chord[0] / 2, time, 0.8, 0.07);
    if (step % 2 === 1) this.crackle(time, 0.018);
  }

  private vrock(step: number, time: number): void {
    const beat = step % 16;
    if (beat % 2 === 0) {
      const bass = VROCK_BASS[Math.floor(step / 2) % VROCK_BASS.length];
      this.note('sawtooth', bass, time, 0.16, 0.09, 700);
    }
    if (beat % 2 === 1) {
      const arp = VROCK_ARP[Math.floor(step / 2) % VROCK_ARP.length];
      this.note('square', arp, time, 0.12, 0.035, 3200);
    }
    if (beat % 4 === 2) this.hat(time, 0.02);
  }

  private phonk(step: number, time: number): void {
    const beat = step % 16;
    if (beat === 0 || beat === 6 || beat === 10) {
      const bass = PHONK_BASS[Math.floor(step / 8) % PHONK_BASS.length];
      this.note('sine', bass, time, 0.35, 0.12);
    }
    if (beat % 4 === 2) this.note('square', 780, time, 0.06, 0.035, 2400);
    if (beat % 2 === 0) this.hat(time, 0.016);
    if (beat === 8) this.note('sine', PHONK_BASS[0] * 2, time, 0.2, 0.05);
  }

  private scanner(step: number, time: number): void {
    this.crackle(time, step % 2 === 0 ? 0.02 : 0.012);
    if (step % 24 === 0) {
      this.note('square', 1180, time, 0.07, 0.03);
      this.note('square', 1480, time + 0.09, 0.07, 0.03);
    }
    if (step % 64 === 32) this.note('sawtooth', 180, time, 0.5, 0.02, 900);
  }

  private note(
    type: OscillatorType,
    frequency: number,
    time: number,
    duration: number,
    volume: number,
    cutoff?: number,
  ): void {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, time);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    if (cutoff) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(this.out);
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private hat(time: number, volume: number): void {
    this.noiseBurst(time, 0.045, 6500, 'highpass', volume);
  }

  private crackle(time: number, volume: number): void {
    this.noiseBurst(time, 0.03, 2600 + Math.random() * 3200, 'bandpass', volume);
  }

  private noiseBurst(
    time: number,
    duration: number,
    frequency: number,
    type: BiquadFilterType,
    volume: number,
  ): void {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.out);
    source.start(time, Math.random() * 1.5);
    source.stop(time + duration + 0.01);
  }

  dispose(): void {
    this.out.disconnect();
  }
}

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
  private drillGain: GainNode | null = null;
  private drillSource: AudioBufferSourceNode | null = null;
  private drillFilter: BiquadFilterNode | null = null;
  private rotorGain: GainNode | null = null;
  private rotorSource: AudioBufferSourceNode | null = null;
  private rotorFilter: BiquadFilterNode | null = null;
  private rotorLfo: OscillatorNode | null = null;
  private rotorDepth: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rotorLevel = 0;
  private windLevel = -1;
  private enabled = true;
  private radioEngine: CarRadioEngine | null = null;
  private radioChannel = 0;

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

    const drillSource = ctx.createBufferSource();
    drillSource.buffer = buffer;
    drillSource.loop = true;
    const drillFilter = ctx.createBiquadFilter();
    drillFilter.type = 'bandpass';
    drillFilter.frequency.value = 260;
    drillFilter.Q.value = 3.4;
    const drillGain = ctx.createGain();
    drillGain.gain.value = 0;
    drillSource.connect(drillFilter);
    drillFilter.connect(drillGain);
    drillGain.connect(master);
    drillSource.start();
    this.drillSource = drillSource;
    this.drillFilter = drillFilter;
    this.drillGain = drillGain;

    this.radioEngine = new CarRadioEngine(ctx, master, buffer);
    this.radioEngine.setChannel(this.radioChannel);

    // Rotor chop: low-passed noise gated by a slow LFO so it pulses "chop-chop".
    const rotorSource = ctx.createBufferSource();
    rotorSource.buffer = buffer;
    rotorSource.loop = true;
    const rotorFilter = ctx.createBiquadFilter();
    rotorFilter.type = 'lowpass';
    rotorFilter.frequency.value = 420;
    rotorFilter.Q.value = 1.4;
    const rotorGain = ctx.createGain();
    rotorGain.gain.value = 0;
    const rotorLfo = ctx.createOscillator();
    rotorLfo.type = 'triangle';
    rotorLfo.frequency.value = 9;
    const rotorDepth = ctx.createGain();
    rotorDepth.gain.value = 0.5;
    rotorSource.connect(rotorFilter);
    rotorFilter.connect(rotorGain);
    rotorGain.connect(rotorDepth);
    rotorDepth.connect(master);
    rotorLfo.connect(rotorDepth.gain);
    rotorSource.start();
    rotorLfo.start();
    this.rotorSource = rotorSource;
    this.rotorFilter = rotorFilter;
    this.rotorGain = rotorGain;
    this.rotorLfo = rotorLfo;
    this.rotorDepth = rotorDepth;

    // Wind rush while free-falling or gliding under a canopy.
    const windSource = ctx.createBufferSource();
    windSource.buffer = buffer;
    windSource.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 900;
    windFilter.Q.value = 0.8;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSource.start();
    this.windSource = windSource;
    this.windFilter = windFilter;
    this.windGain = windGain;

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
    if (weaponIndex === WEAPONS.bat.index) {
      this.bat(volume);
      return;
    }
    if (weaponIndex === WEAPONS.grenade.index) {
      this.grenadeThrow(volume);
      return;
    }
    if (weaponIndex === WEAPONS.shotgun.index) {
      // Shotgun boom
      this.noiseBurst(0.26, 620, 0.7, volume * 0.85, 'lowpass');
      this.tone(120, 34, 0.22, volume * 0.3, 'sawtooth');
      return;
    }
    if (weaponIndex === WEAPONS.carbine.index) {
      // Carbine punch
      this.noiseBurst(0.11, 1750, 1.0, volume * 0.62);
      this.tone(240, 62, 0.14, volume * 0.18, 'sawtooth');
      return;
    }
    if (weaponIndex === WEAPONS.smg.index) {
      this.noiseBurst(0.085, 2100, 0.9, volume * 0.5);
      this.tone(220, 55, 0.13, volume * 0.14, 'square');
      return;
    }
    this.noiseBurst(0.15, 1200, 0.9, volume * 0.5);
    this.tone(170, 55, 0.13, volume * 0.14, 'square');
  }

  bat(volume = 1): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(0.12, 850, 1.2, volume * 0.24);
    this.tone(190, 80, 0.1, volume * 0.08, 'triangle');
  }

  grenadeThrow(volume = 1): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(0.05, 2600, 1.6, volume * 0.18);
    this.tone(1200, 1650, 0.07, volume * 0.1, 'square');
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

  /** Looping drill motor whose pitch rises with vault progress. */
  drill(active: boolean, progressRatio = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.drillGain || !this.drillFilter) return;
    const now = ctx.currentTime;
    const ratio = Math.min(1, Math.max(0, progressRatio));
    const target = active && this.enabled ? 0.08 + ratio * 0.06 : 0;
    this.drillGain.gain.setTargetAtTime(target, now, 0.06);
    if (active) {
      this.drillFilter.frequency.setTargetAtTime(210 + ratio * 300, now, 0.1);
    }
  }

  heistPickup(): void {
    this.tone(520, 820, 0.07, 0.12, 'triangle');
  }

  /** Cash-register sting when a contract is funded. */
  bountyPlaced(): void {
    this.tone(660, 990, 0.09, 0.13, 'triangle');
    window.setTimeout(() => this.tone(990, 1320, 0.12, 0.12, 'triangle'), 80);
  }

  /** Bigger payout jingle when a hunter claims the escrow. */
  bountyClaimed(): void {
    this.cash();
    window.setTimeout(() => this.tone(1046, 1568, 0.16, 0.16, 'triangle'), 140);
  }

  /** Two descending blips: someone just put money on your head. */
  bountyAlert(): void {
    this.tone(520, 400, 0.14, 0.16, 'square');
    window.setTimeout(() => this.tone(400, 300, 0.2, 0.15, 'square'), 170);
  }

  /** Short clink when chips are bought or cashed out. */
  chip(): void {
    this.tone(1046, 1568, 0.06, 0.12, 'square');
    window.setTimeout(() => this.tone(1568, 2093, 0.05, 0.08, 'sine'), 55);
  }

  /** Reel whirr while the client animates a spin. */
  slotSpin(): void {
    this.noiseBurst(0.4, 1900, 2.4, 0.13, 'bandpass');
    this.tone(280, 620, 0.38, 0.05, 'triangle');
  }

  /** Rising jackpot arpeggio on a winning spin. */
  slotWin(): void {
    this.tone(660, 880, 0.1, 0.16, 'triangle');
    window.setTimeout(() => this.tone(880, 1174, 0.1, 0.16, 'triangle'), 90);
    window.setTimeout(() => this.tone(1174, 1568, 0.18, 0.17, 'triangle'), 180);
  }

  /** Dull two-note thud when a spin misses. */
  slotLose(): void {
    this.tone(320, 190, 0.18, 0.14, 'sawtooth');
    window.setTimeout(() => this.tone(190, 120, 0.22, 0.12, 'sawtooth'), 150);
  }

  /** Rising major chord that swells when the player levels up. */
  levelUp(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, index) => {
      window.setTimeout(() => this.tone(freq, freq * 1.01, 0.24, 0.16, 'triangle'), index * 85);
    });
    window.setTimeout(() => this.tone(1046.5, 1567.98, 0.35, 0.14, 'triangle'), 360);
  }

  /** Two-note "ting" when an achievement unlocks. */
  achievement(): void {
    this.tone(1046.5, 1318.51, 0.1, 0.15, 'triangle');
    window.setTimeout(() => this.tone(1318.51, 1760, 0.16, 0.14, 'triangle'), 95);
  }

  /**
   * Rotor chop of the nearest airframe. `volume` is `0..1`, `0` silences it;
   * the LFO and the filter open up with a spooled engine.
   */
  helicopter(volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.rotorGain || !this.rotorFilter || !this.rotorLfo) return;
    const level = this.enabled ? Math.min(1, Math.max(0, volume)) : 0;
    if (Math.abs(level - this.rotorLevel) < 0.01) return;
    this.rotorLevel = level;
    const now = ctx.currentTime;
    this.rotorGain.gain.setTargetAtTime(level * 0.22, now, 0.15);
    this.rotorFilter.frequency.setTargetAtTime(260 + level * 900, now, 0.2);
    this.rotorLfo.frequency.setTargetAtTime(7 + level * 12, now, 0.2);
  }

  /** Free-fall / canopy wind. `intensity` is `0..1`; `0` fades it out. */
  wind(intensity: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.windGain || !this.windFilter) return;
    const level = this.enabled ? Math.min(1, Math.max(0, intensity)) : 0;
    if (Math.abs(level - this.windLevel) < 0.01) return;
    this.windLevel = level;
    const now = ctx.currentTime;
    this.windGain.gain.setTargetAtTime(level * 0.16, now, 0.2);
    this.windFilter.frequency.setTargetAtTime(720 + level * 1400, now, 0.25);
  }

  thunder(): void {
    if (!this.ctx || !this.master) return;
    this.noiseBurst(2.2, 120, 0.6, 0.55, 'lowpass');
    this.tone(52, 20, 1.8, 0.22, 'sawtooth');
  }

  setRadioChannel(channel: number): void {
    this.radioChannel = channel;
    this.radioEngine?.setChannel(channel);
  }

  radio(active: boolean): void {
    this.radioEngine?.update(active && this.enabled);
  }

  dispose(): void {
    this.radioEngine?.dispose();
    this.radioEngine = null;
    this.engineOsc?.stop();
    this.sirenOsc?.stop();
    for (const source of [
      this.rainSource,
      this.turboSource,
      this.drillSource,
      this.rotorSource,
      this.windSource,
    ]) {
      try {
        source?.stop();
      } catch {
        /* already stopped */
      }
    }
    try {
      this.rotorLfo?.stop();
    } catch {
      /* already stopped */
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
    this.drillGain = null;
    this.drillSource = null;
    this.drillFilter = null;
    this.rotorGain = null;
    this.rotorSource = null;
    this.rotorFilter = null;
    this.rotorLfo = null;
    this.rotorDepth = null;
    this.rotorLevel = 0;
    this.windGain = null;
    this.windSource = null;
    this.windFilter = null;
    this.windLevel = -1;
  }
}
