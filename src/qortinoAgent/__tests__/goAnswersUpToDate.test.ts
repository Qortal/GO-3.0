import { describe, expect, it } from 'vitest';
import goldenAnswers from '../goldenAnswers.json';
import { lookupGoldenAnswer } from '../goldenMatch';

const instantAnswer = (question: string) =>
  lookupGoldenAnswer(question).instant?.entry;

const answerOf = (id: string) =>
  goldenAnswers.entries.find((entry) => entry.id === id)?.a ?? '';

describe('Qortino answers about the public node in GO', () => {
  it.each([
    ["What can't I do in GO on the public node?", 'go-040'],
    ['What is the public node in Qortal GO?', 'go-034'],
  ])('leaves blocking and publishing out of the limits: %s', (question, id) => {
    const entry = instantAnswer(question);
    expect(entry?.id).toBe(id);
    expect(entry!.a).toMatch(/up to 500 MB per file/);
    expect(entry!.a).not.toMatch(
      /block(ing)? accounts|can't publish|not take QDN uploads/
    );
  });

  it.each([
    ["Why can't I publish from GO on the public node?", 'qdn-058'],
    ['Can I publish a website from Qortal GO?', 'qdn-120'],
    ['How do I change my avatar in GO?', 'go-083'],
    ["How do I post to Torq from GO's Home?", 'go-094'],
  ])('says that publishing works there: %s', (question, id) => {
    const entry = instantAnswer(question);
    expect(entry?.id).toBe(id);
    expect(entry!.a).toMatch(
      /works on the public node|public node GO uses by default takes publishes/
    );
  });

  // GO publishes through a public node as through any other.
  it('has no answer that says the public node takes no uploads', () => {
    const saying = goldenAnswers.entries
      .filter((entry) =>
        /public node[^.]*(takes no|does(n't| not) take|refuses)( QDN)? uploads/i.test(
          entry.a
        )
      )
      .map((entry) => entry.id);
    expect(saying).toEqual([]);
  });

  // The picture of a card is the one publish GO keeps off the public node.
  it.each(['qdn-058', 'go-040', 'hw-067', 'hw-111'])(
    'says that the picture of a Qortal Card needs an own node: %s',
    (id) => {
      expect(answerOf(id)).toMatch(/own node/);
      expect(answerOf(id)).toMatch(/Card avatar|picture of a Qortal Card/);
    }
  );
});

describe("Qortino answers about GO's buttons", () => {
  it('knows that Back goes back a page in a Q-App', () => {
    const entry = instantAnswer("What does Android's back button do in GO?");
    expect(entry?.id).toBe('go-041');
    expect(entry!.a).toMatch(/goes back a page in the app/);
    expect(entry!.a).not.toMatch(/use its own buttons/);
  });

  it('names the buttons of the address window', () => {
    const entry = instantAnswer("What are the buttons in GO's top bar?");
    expect(entry?.id).toBe('go-111');
    expect(entry!.a).toMatch(/Pin, Share, Copy, QR code and Reload/);
  });

  it.each(['go-137', 'go-156'])(
    'knows the dots of the Apps button: %s',
    (id) => {
      expect(answerOf(id)).toMatch(/Apps button shows a dot for each/);
    }
  );

  it('names the button for private apps as GO does', () => {
    const entry = instantAnswer('How do I open the Q-Apps library in GO?');
    expect(entry?.id).toBe('go-109');
    expect(entry!.a).toMatch(/Private \(your private apps\)/);
    expect(answerOf('dev-150')).toMatch(/in GO under Private/);
  });
});

describe('Qortino answers about seed phrases and passwords in GO', () => {
  it.each(['fix-052', 'sec-019', 'sec-026', 'sec-028'])(
    'does not say that GO imports a phrase unchecked: %s',
    (id) => {
      expect(answerOf(id)).not.toMatch(
        /does not check the words|uses the phrase exactly as (you type it|typed)|cannot tell a wrong seedphrase from a right one/
      );
    }
  );

  it.each(['go-049', 'sec-135'])(
    'a forgotten password does not need the account removed: %s',
    (id) => {
      expect(answerOf(id)).toMatch(/seedphrase/);
      expect(answerOf(id)).not.toMatch(
        /remove the account and import|Remove, then Import/
      );
    }
  );
});

// With background sync on "While charging", a friend's message wakes GO.
it.each(['gochat-130', 'gochat-135', 'fix-062', 'fix-067'])(
  'knows that friends reach GO on battery: %s',
  (id) => {
    expect(answerOf(id)).toMatch(/friend[^.]*(wakes|writes)|wakes[^.]*friend/);
  }
);

describe('Qortino answers about what else is new in GO', () => {
  it('offers people without Qortal a link for any browser', () => {
    const entry = instantAnswer(
      'Can I share a qortal:// link with people outside Qortal?'
    );
    expect(entry?.id).toBe('qdn-125');
    expect(entry!.a).toMatch(/Web link and tap Share/);
  });

  it('explains the number on the picture of a group', () => {
    const entry = instantAnswer(
      'What do the numbers and marks on group rows mean in GO?'
    );
    expect(entry?.id).toBe('gochat-015');
    expect(entry!.a).toMatch(/mentions of you and replies to you/);
    expect(entry!.a).not.toMatch(/number shows how many messages/);
  });

  it('goes on with an update after Android closed GO', () => {
    expect(answerOf('go-019')).toMatch(/open GO again/);
    expect(answerOf('go-019')).not.toMatch(/tap Install update again/);
  });

  it('says the same about connecting in the notification as at the badge', () => {
    const connecting = /connecting: [^.]*no data has come in from a hub/i;
    expect(answerOf('rns-142')).toMatch(connecting);
    expect(answerOf('rns-150')).toMatch(connecting);
  });

  it('knows that GO corrects for a wrong clock', () => {
    expect(answerOf('rns-180')).toMatch(/corrects for a wrong one/);
    expect(answerOf('fix-087')).toMatch(/GO corrects for it/);
  });

  it('leads to the publish that needs the API key', () => {
    expect(answerOf('qdn-059')).toMatch(/Ongoing transactions/);
  });
});
