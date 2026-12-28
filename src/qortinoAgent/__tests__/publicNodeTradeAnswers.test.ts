import { describe, expect, it } from 'vitest';
import goldenAnswers from '../goldenAnswers.json';
import { lookupGoldenAnswer } from '../goldenMatch';

const answerTo = (question: string) =>
  lookupGoldenAnswer(question).instant?.entry;

// GO refuses to buy or sell QORT with other coins through a public node, so
// Qortino's answers must not send people there.
describe('Qortino answers about trading coins on the public node', () => {
  it.each([
    ["Why can't I buy QORT on the public node?"],
    ['cant buy qort in go'],
    // How people asked while GO still bought through the trade proxy.
    ['Why does buying on the public node take up to 3 minutes?'],
  ])('says a buy needs your own node: %s', (question) => {
    const entry = answerTo(question);
    expect(entry?.id).toBe('trade-081');
    expect(entry!.a).toContain('a node you run yourself');
  });

  it('tells people who tried to buy there what to do with that coin', () => {
    const entry = answerTo(
      'What is the trade proxy warning when I buy QORT on the public node?'
    );
    expect(entry?.id).toBe('sec-012');
    expect(entry!.a).toContain('GO no longer does this');
    // The key was sent before the trade was known to work.
    expect(entry!.a).toContain('even if the buy failed');
    expect(entry!.a).toContain('do not use the old address again');
    // GO does not send other coins on the public node either.
    expect(entry!.a).toContain('needs your own node too');
  });

  it('has no answer that still offers the trade proxy', () => {
    const offering = goldenAnswers.entries
      .filter((e) => /trade proxy/i.test(e.a) && !/no longer/i.test(e.a))
      .map((e) => e.id);
    expect(offering).toEqual([]);
  });
});
