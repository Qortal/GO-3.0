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

  // Somebody who isn't a friend alerts once, until that chat is read.
  for (const [question, id] of [
    ["Why don't I get notifications for DMs in GO?", 'gochat-130'],
    ['How do I add someone as a friend in GO?', 'gochat-149'],
    ['Can anyone send me a DM in GO?', 'gochat-177'],
  ]) {
    it(`knows that strangers alert once: ${question}`, () => {
      const entry = lookupGoldenAnswer(question).instant?.entry;
      expect(entry?.id).toBe(id);
      expect(entry!.a).toMatch(/\bonce\b|\bone phone alert\b/);
      expect(entry!.a).toMatch(/until you have read that chat/);
    });
  }

  it('has no GO answer that says only friends alert', () => {
    const saying = goldenAnswers.entries
      .filter(
        (e) =>
          e.id.startsWith('go') &&
          /only (alerts|gives)[^.]*friends|DMs from people you added/i.test(e.a)
      )
      .map((e) => e.id);
    expect(saying).toEqual([]);
  });

  it('has no GO answer that sends people to the old switch', () => {
    const saying = goldenAnswers.entries
      .filter((e) => e.id.startsWith('go') && OLD_SWITCH.test(e.a))
      .map((e) => e.id);
    expect(saying).toEqual([]);
  });
});
