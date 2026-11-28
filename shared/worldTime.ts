import { TIME_CYCLE, WEATHER_KINDS } from './config';
import type { WeatherKind } from './config';
import { TAU, clamp } from './math';

const DAY_MINUTES = 24 * 60;

/** Wrap any world time value into `[0, 1)`. */
export function normalizeWorldTime(time: number): number {
  if (!Number.isFinite(time)) return 0;
  return ((time % 1) + 1) % 1;
}

/** Advance the world clock by `dt` real seconds, wrapping at midnight. */
export function advanceWorldTime(time: number, dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return normalizeWorldTime(time);
  return normalizeWorldTime(normalizeWorldTime(time) + dt / TIME_CYCLE.dayLengthSec);
}

/** Format a world time as a 24h `HH:MM` clock. */
export function formatWorldTime(time: number): string {
  const total = Math.floor(normalizeWorldTime(time) * DAY_MINUTES) % DAY_MINUTES;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Sun height on the sky dome: -1 at midnight, 0 at sunrise/sunset, 1 at noon. */
export function sunElevation(time: number): number {
  return Math.sin((normalizeWorldTime(time) - 0.25) * TAU);
}

/** 0 at night, 1 in full daylight, smoothly blended around dawn and dusk. */
export function daylightFactor(time: number): number {
  return clamp((sunElevation(time) + 0.18) / 0.55, 0, 1);
}

export function nightFactor(time: number): number {
  return 1 - daylightFactor(time);
}

export function isNight(time: number): boolean {
  const t = normalizeWorldTime(time);
  return t >= TIME_CYCLE.nightStart || t < TIME_CYCLE.nightEnd;
}

/** Random weather duration in real seconds, clamped to the configured window. */
export function weatherDuration(random: () => number = Math.random): number {
  const roll = clamp(random(), 0, 1);
  return TIME_CYCLE.weatherMinSec + roll * (TIME_CYCLE.weatherMaxSec - TIME_CYCLE.weatherMinSec);
}

/** Weighted pick that always changes the weather from `current`. */
export function pickWeather(current: WeatherKind, random: () => number = Math.random): WeatherKind {
  const weights = TIME_CYCLE.weatherWeights;
  let total = 0;
  for (let i = 0; i < WEATHER_KINDS.length; i++) {
    if (WEATHER_KINDS[i] !== current) total += weights[i];
  }
  if (total <= 0) return current;
  let roll = clamp(random(), 0, 0.999999) * total;
  for (let i = 0; i < WEATHER_KINDS.length; i++) {
    const kind = WEATHER_KINDS[i];
    if (kind === current) continue;
    roll -= weights[i];
    if (roll < 0) return kind;
  }
  return WEATHER_KINDS.find((kind) => kind !== current) ?? 'clear';
}

export function weatherLabel(weather: WeatherKind): string {
  switch (weather) {
    case 'rain':
      return 'Mưa';
    case 'fog':
      return 'Sương mù';
    default:
      return 'Trời quang';
  }
}

export function weatherIcon(weather: WeatherKind): string {
  switch (weather) {
    case 'rain':
      return '🌧';
    case 'fog':
      return '🌫';
    default:
      return '☀';
  }
}
