import { beforeAll, describe, expect, it } from 'vitest';
import i18n, { ensureLanguageLoaded } from '../i18n/i18n';
import type { GoClockState } from '../plugins/QortalBackground';
import { phoneClockLabel } from './phoneClockLabel';

const MIN = 60_000;
const HOUR = 60 * MIN;
const label = (
  measuredOffsetMs: number | null,
  { corrected = true, autoTime = false, language = 'en' } = {}
) => {
  const clock: GoClockState = {
    offsetMs: corrected ? (measuredOffsetMs ?? 0) : 0,
    measuredOffsetMs,
    confirmed: corrected,
    autoTime,
    rev: 1,
  };
  return phoneClockLabel(clock, i18n.getFixedT(language), language);
};

describe('phoneClockLabel', () => {
  beforeAll(() => ensureLanguageLoaded('de'));

  it('says nothing while the clock is right or not known', () => {
    expect(phoneClockLabel(null, i18n.getFixedT('en'), 'en')).toBeNull();
    expect(label(null)).toBeNull();
    expect(label(29_999)).toBeNull();
    expect(label(-29_999)).toBeNull();
  });

  it('says by how much, which way, and that GO corrects it', () => {
    expect(label(45_000)).toBe('45 sec ahead, corrected');
    expect(label(60 * MIN + 900)).toBe('60 min ahead, corrected');
    expect(label(-5.5 * HOUR)).toBe('5.5 hr behind, corrected');
    // Arabic has a word of its own for two days, so those are hours.
    expect(label(48 * HOUR)).toBe('48 hr ahead, corrected');
    expect(label(72 * HOUR)).toBe('3 days ahead, corrected');
  });

  it('says what to do when GO does not', () => {
    expect(label(60 * MIN, { corrected: false })).toBe(
      '60 min ahead — turn on automatic time'
    );
    // It is on already: nothing to turn on.
    expect(label(60 * MIN, { corrected: false, autoTime: true })).toBe(
      '60 min ahead'
    );
  });

  it('is in the reader’s language', () => {
    expect(label(60 * MIN, { language: 'de' })).toBe(
      'geht 60 Min. vor, korrigiert'
    );
  });
});
