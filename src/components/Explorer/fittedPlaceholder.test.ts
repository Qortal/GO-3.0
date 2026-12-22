import { describe, expect, it } from 'vitest';
import { fitPlaceholder } from './fittedPlaceholder';

/** Every character 8 px wide. */
const measure = (text: string) => Array.from(text).length * 8;

describe('a placeholder fitted to its field', () => {
  const text = 'Name, address or transaction signature';

  it('stays whole when it fits', () => {
    expect(fitPlaceholder(text, measure(text), measure)).toBe(text);
  });

  it('stays whole while the field has no width yet', () => {
    expect(fitPlaceholder(text, 0, measure)).toBe(text);
  });

  it('ends with “…” after the last whole word that fits, never mid-word', () => {
    // Room for 30 characters: "Name, address or transaction…" is 29.
    expect(fitPlaceholder(text, 30 * 8, measure)).toBe(
      'Name, address or transaction…'
    );
    // A comma isn't left before the ellipsis.
    expect(fitPlaceholder(text, 14 * 8, measure)).toBe('Name, address…');
    expect(fitPlaceholder(text, 7 * 8, measure)).toBe('Name…');
  });

  it('never measures wider than its room', () => {
    for (let room = 16; room < measure(text); room += 3) {
      expect(measure(fitPlaceholder(text, room, measure))).toBeLessThanOrEqual(
        room
      );
    }
  });

  it('cuts a language written without spaces after a character', () => {
    const ja = '名前、アドレス、またはトランザクション署名';
    expect(fitPlaceholder(ja, 8 * 8, measure)).toBe('名前、アドレス…');
    expect(fitPlaceholder(ja, 3 * 8, measure)).toBe('名前…');
  });

  it('keeps as many letters as fit when not even its first word does', () => {
    expect(fitPlaceholder('Lohkoketjuselain haku', 5 * 8, measure)).toBe(
      'Lohk…'
    );
  });
});
