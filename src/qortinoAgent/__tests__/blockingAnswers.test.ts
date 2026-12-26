import { describe, expect, it } from 'vitest';
import goldenAnswers from '../goldenAnswers.json';
import { lookupGoldenAnswer } from '../goldenMatch';

// The block list is kept on the phone: GO blocks people on a public node too.
describe('Qortino answers about blocking people in GO', () => {
  for (const question of [
    'Can I block someone in Qortal GO?',
    'go blocked accounts',
    'blocking public node go',
  ]) {
    it(`says that it works on any node: ${question}`, () => {
      const entry = lookupGoldenAnswer(question).instant?.entry;
      expect(entry?.id).toBe('go-070');
      expect(entry!.a).toMatch(/on any node/);
      expect(entry!.a).toMatch(/Settings → Blocked/);
      expect(entry!.a).not.toMatch(/not available|operator decides/);
    });
  }

  for (const id of ['node-006', 'fix-041']) {
    it(`leaves GO out of what needs an own node: ${id}`, () => {
      const entry = goldenAnswers.entries.find((e) => e.id === id);
      expect(entry?.a).toMatch(/GO[^.]*block people on any node/);
    });
  }
});
