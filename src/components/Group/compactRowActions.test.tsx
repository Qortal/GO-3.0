import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { ensureLanguageLoaded } from '../../i18n/i18n';
import { ListOfBans } from './ListOfBans';
import { ListOfInvites } from './ListOfInvites';
import { ListOfJoinRequests } from './ListOfJoinRequests';

vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('./groupApi', () => ({ getNameInfo: vi.fn(async () => 'Alice') }));
vi.mock('./CachedAvatars', () => ({ CachedUserAvatar: () => null }));
// jsdom has no layout, so give the virtualized list a real viewport.
vi.mock('react-virtualized', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-virtualized')>();
  return {
    ...actual,
    AutoSizer: ({
      children,
    }: {
      children: (size: { height: number; width: number }) => ReactNode;
    }) => children({ height: 600, width: 400 }),
  };
});

/**
 * The Galaxy S8+ reports `hover: hover` although it is worked with a finger,
 * so the styles have to ask for a coarse pointer as well.
 */
const TOUCH = '(hover: none), (pointer: coarse)';

/** What the styles for touch screens set on `element`. */
const touchStyles = (element: Element) => {
  const styles: Record<string, string> = {};
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      if ((rule as CSSMediaRule).media?.mediaText !== TOUCH) continue;
      for (const inner of Array.from((rule as CSSMediaRule).cssRules)) {
        const { selectorText, style } = inner as CSSStyleRule;
        if (!element.matches(selectorText)) continue;
        for (const name of Array.from(style)) {
          styles[name] = style.getPropertyValue(name);
        }
      }
    }
  }
  return styles;
};

const props = {
  compact: true,
  groupId: 42,
  setInfoSnack: vi.fn(),
  setOpenSnack: vi.fn(),
  show: vi.fn(),
};

describe('the button of a row in Members, on a touch screen', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        json: async () => [
          { groupId: 42, invitee: 'Q1', joiner: 'Q1', offender: 'Q1' },
        ],
      }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [
      'join requests',
      <ListOfJoinRequests {...props} onCountChange={vi.fn()} />,
      'Accept join request',
      'Beitrittsanfrage annehmen',
    ],
    [
      'invites',
      <ListOfInvites {...props} />,
      'Cancel invitation',
      'Einladung abbrechen',
    ],
    [
      'bans',
      <ListOfBans {...props} isAdmin isOwner ownerAddress="Qowner" />,
      'Cancel ban',
      'Sperrung aufheben',
    ],
  ])(
    '%s: shows without hover, big enough to tap, and says what it does',
    async (_list, list, english, german) => {
      await i18n.changeLanguage('en');
      const { rerender } = render(list);
      const button = await screen.findByRole('button', { name: english });
      expect(touchStyles(button)).toMatchObject({
        height: '40px',
        opacity: '1',
        'pointer-events': 'auto',
        width: '44px',
      });

      await ensureLanguageLoaded('de');
      await i18n.changeLanguage('de');
      rerender(list);
      expect(
        await screen.findByRole('button', { name: german })
      ).toBeInTheDocument();
    }
  );
});
