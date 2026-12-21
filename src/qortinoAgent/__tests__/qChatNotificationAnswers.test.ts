import { describe, expect, it } from 'vitest';
import goldenAnswers from '../goldenAnswers.json';
import { lookupGoldenAnswer } from '../goldenMatch';

// GO no longer has a single Q-Chat "Mention notifications" switch: Q-Chat
// notifications are a level (All Messages, Only @Mentions, None) with
// mutes, chosen in Q-Chat settings or from a group's, category's or
// channel's menu. Qortino must not send people to the old switch.
const OLD_SWITCH =
  /Mention notifications switch|turn off Mention notifications|mention alert switch|Q-Chat mention switch|same switch is on the Hub tab/i;

describe('Qortino answers about Q-Chat notifications in GO', () => {
  for (const question of [
    'How do I turn off mention notifications in GO?',
    'turn off mentions go',
    'stop mention alerts q-chat',
  ]) {
    it(`points to the notification levels: ${question}`, () => {
      const entry = lookupGoldenAnswer(question).instant?.entry;
      expect(entry?.id).toBe('gochat-128');
      expect(entry!.a).toMatch(/Notification Settings/);
      expect(entry!.a).toMatch(/\bNone\b/);
      expect(entry!.a).toMatch(/Apply to All Groups/);
      expect(entry!.a).not.toMatch(OLD_SWITCH);
    });
  }

  it('lists Notifications among the Q-Chat settings without the old switch', () => {
    const entry = lookupGoldenAnswer('Where are the Q-Chat settings in GO?')
      .instant?.entry;
    expect(entry?.id).toBe('gochat-088');
    expect(entry!.a).toMatch(/Notifications/);
    expect(entry!.a).not.toMatch(OLD_SWITCH);
  });

  it('has no GO answer that sends people to the old switch', () => {
    const saying = goldenAnswers.entries
      .filter((e) => e.id.startsWith('go') && OLD_SWITCH.test(e.a))
      .map((e) => e.id);
    expect(saying).toEqual([]);
  });
});
