import { act, cleanup, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import {
  memberGroupsAtom,
  reticulumChatSummariesAtom,
  reticulumDirectSummariesAtom,
  userInfoAtom,
} from '../../atoms/global';
import { MobileTabBar } from './MobileTabBar';

vi.mock('./useMobileTabNavigation', () => ({
  useMobileTabNavigation: () => ({ active: 'home', go: vi.fn() }),
}));

/** The emotion rules applied to `el` (its css-* classes), as one string. */
const cssFor = (el: Element): string => {
  const sheet = Array.from(document.querySelectorAll('style'))
    .map((s) => s.textContent ?? '')
    .join('\n');
  return Array.from(el.classList)
    .filter((c) => c.startsWith('css-'))
    .map((c) => {
      const at = sheet.indexOf(`.${c}{`);
      return at < 0 ? '' : sheet.slice(at, sheet.indexOf('}', at) + 1);
    })
    .join('\n');
};

type Unread = 'post' | 'mention' | 'reply';

const seedStore = ({ group, dm }: { group?: Unread; dm?: boolean }) => {
  const store = createStore();
  store.set(userInfoAtom, { address: 'Qme' } as never);
  store.set(memberGroupsAtom, [{ groupId: 7, groupName: 'Hikers' }] as never);
  const counts = {
    unreadCount: group ? 1 : 0,
    mentionCount: group === 'mention' ? 1 : 0,
    replyCount: group === 'reply' ? 1 : 0,
    mentionOrReplyCount: group === 'mention' || group === 'reply' ? 1 : 0,
    hasUnreadMention: group === 'mention',
  };
  store.set(reticulumChatSummariesAtom, {
    '7': {
      groupId: 7,
      ...counts,
      channels: [{ channelId: 'general', ...counts }],
    },
  } as never);
  store.set(
    reticulumDirectSummariesAtom,
    dm ? { Qfriend: { unreadCount: 1 } } : {}
  );
  return store;
};

const renderBar = (
  variant: 'bottom' | 'inline',
  unread: Parameters<typeof seedStore>[0]
) =>
  render(
    <Provider store={seedStore(unread)}>
      <MobileTabBar
        desktopViewMode="home"
        setDesktopViewMode={vi.fn()}
        variant={variant}
      />
    </Provider>
  );

/** The dots on the Chat button: whether each one pulses. */
const dotsOn = (button: HTMLElement) =>
  Array.from(button.querySelectorAll('div[aria-hidden="true"]')).map((el) =>
    cssFor(el).includes('mobile-chat-unread-pulse')
  );

describe.each(['bottom', 'inline'] as const)(
  "the Chat button's unread dots (%s)",
  (variant) => {
    afterEach(async () => {
      cleanup();
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    });

    it('has none for a plain post in a group', () => {
      renderBar(variant, { group: 'post' });
      expect(dotsOn(screen.getByRole('button', { name: 'Chat' }))).toEqual([]);
    });

    it.each(['mention', 'reply'] as const)(
      'has a still dot for a %s in a group, and says so',
      (group) => {
        renderBar(variant, { group });
        expect(
          dotsOn(
            screen.getByRole('button', {
              name: 'Chat, unread mentions or replies in groups',
            })
          )
        ).toEqual([false]);
      }
    );

    it('pulses for a direct message', () => {
      renderBar(variant, { dm: true });
      expect(
        dotsOn(
          screen.getByRole('button', { name: 'Chat, unread direct messages' })
        )
      ).toEqual([true]);
    });

    it('shows both side by side', () => {
      renderBar(variant, { dm: true, group: 'mention' });
      expect(
        dotsOn(
          screen.getByRole('button', {
            name: 'Chat, unread direct messages, unread mentions or replies in groups',
          })
        )
      ).toEqual([false, true]);
    });

    it("uses the language's own names", async () => {
      renderBar(variant, { group: 'mention' });
      await act(async () => {
        await i18n.changeLanguage('de');
      });
      expect(
        await screen.findByRole('button', {
          name: 'Chat, ungelesene Erwähnungen oder Antworten in Gruppen',
        })
      ).toBeInTheDocument();
      await act(async () => {
        await i18n.changeLanguage('fr');
      });
      const home = await screen.findByRole('button', { name: 'Accueil' });
      // What the button shows is what is read out.
      if (variant === 'bottom') expect(home).toHaveTextContent('Accueil');
    });
  }
);
