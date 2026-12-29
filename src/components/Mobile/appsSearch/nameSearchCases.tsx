/**
 * What Enter does with a name typed in a search, the same for every box that
 * has one. Each box's test renders it for these cases.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../i18n/i18n';
import { availableQappsAtom } from '../../../atoms/appsAtoms';
import { userInfoAtom } from '../../../atoms/global';
import { appLockedAtom } from '../../../atoms/presence';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { NAME_LOOKUP_LIMIT_MS } from '../../../utils/nameDestination';
import { stubNameNode, type NameTestNode } from '../../../utils/nameTestNode';
import { nodeUrlChanged } from '../../../utils/nodeUrlListeners';

type Store = ReturnType<typeof createStore>;

const APP = { name: 'Torq', service: 'APP' };
const WEBSITE = { name: 'Torq', service: 'WEBSITE' };
/** Its title is a name somebody else has. */
const TITLED = {
  name: 'Q-Wallets',
  service: 'APP',
  metadata: { title: 'Wallet' },
};
const LIBRARY = [
  WEBSITE,
  APP,
  TITLED,
  { name: 'Only-Site', service: 'WEBSITE' },
];
const ADDRESS = 'QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWG';

const WATCHED = [
  'addTab',
  'setSelectedTab',
  'openUserLookupDrawer',
  'openRegisterName',
  'openAppsLibrarySearch',
];

export function describeNameSearch(
  box: string,
  { renderBox }: { renderBox: (store: Store) => void }
) {
  describe(`${box}, given a name and Enter`, () => {
    let node: NameTestNode;
    let store: Store;
    /** What was opened: the event, and the app or name in it. */
    let opened: string[];
    const record = (event: CustomEvent) => {
      const { data, addressOrName, name } = event.detail ?? {};
      opened.push(
        [
          event.type,
          data?.service,
          data?.tabId ?? data?.name ?? data?.query ?? addressOrName ?? name,
        ]
          .filter(Boolean)
          .join(' ')
      );
    };

    beforeEach(async () => {
      await i18n.changeLanguage('en');
      vi.useFakeTimers();
      node = stubNameNode();
      opened = [];
      WATCHED.forEach((name) => subscribeToEvent(name, record));
      store = createStore();
      store.set(userInfoAtom, { address: ADDRESS } as never);
    });
    afterEach(() => {
      showTabs([]);
      cleanup();
      nodeUrlChanged('');
      WATCHED.forEach((name) => unsubscribeFromEvent(name, record));
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const show = (library: object[] = LIBRARY) => {
      store.set(availableQappsAtom, library as never);
      renderBox(store);
      act(() => vi.advanceTimersByTime(100));
    };
    const showTabs = (tabs: object[]) =>
      act(() => {
        executeEvent('setTabsToNav', { data: { tabs, selectedTab: null } });
      });
    const field = () => screen.getByRole<HTMLInputElement>('textbox');
    const type = (value: string) => {
      act(() => field().focus());
      fireEvent.change(field(), { target: { value } });
    };
    const press = async (key: string, options = {}) => {
      fireEvent.keyDown(field(), { key, ...options });
      await act(() => vi.advanceTimersByTimeAsync(10));
    };
    const enter = (options = {}) => press('Enter', options);
    const search = async (value: string) => {
      type(value);
      await enter();
    };
    const line = (text: RegExp | string) => screen.queryByText(text);
    const FREE = /isn't registered yet/;
    const signedRow = () =>
      screen
        .queryByTestId('KeyboardReturnRoundedIcon')
        ?.closest('[data-search-row]');

    it('opens its app, also when its website was opened more often', async () => {
      show();
      const { appOpenCountsAtom } = await import('../../../atoms/appsAtoms');
      act(() => store.set(appOpenCountsAtom, { 'WEBSITE|Torq': 10 } as never));
      type('TORQ');
      expect(field()).toHaveAttribute('enterkeyhint', 'go');
      expect(signedRow()).toHaveTextContent(/TorqAppTorq/);
      await enter();
      expect(opened).toEqual(['addTab APP Torq']);
      // In the list: nothing to ask the node.
      expect(node.asked).toEqual([]);
    });

    it('opens its website when it has no app', async () => {
      show();
      await search('only-site');
      expect(opened).toEqual(['addTab WEBSITE Only-Site']);
    });

    it('opens it in the Explorer when it has neither, also when apps match', async () => {
      node.register('wallet');
      show();
      type('wallet');
      expect(document.querySelectorAll('[data-search-row="app"]')).toHaveLength(
        1
      );
      expect(signedRow()).toHaveTextContent('Open “wallet”');
      await enter();
      expect(opened).toEqual(['openUserLookupDrawer wallet']);
    });

    describe('that nobody has', () => {
      it('says so, keeps the text and what matches, and offers to register it', async () => {
        show();
        await search('tor');
        expect(opened).toEqual([]);
        expect(line("The name “tor” isn't registered yet")).toBeInTheDocument();
        expect(line(/still catching up/)).toBeNull();
        expect(field()).toHaveValue('tor');
        expect(
          document.querySelectorAll('[data-search-row="app"]')
        ).toHaveLength(2);
        // Enter has nothing more to say about the name.
        expect(signedRow()?.textContent).toBe('Search the library for “tor”');

        fireEvent.click(screen.getByRole('button', { name: 'Register it' }));
        expect(opened).toEqual(['openRegisterName tor']);
      });

      it('has no button to register it while signed out', async () => {
        store.set(userInfoAtom, {} as never);
        show();
        await search('nobody-yet');
        expect(line(FREE)).toBeInTheDocument();
        expect(line('Register it')).toBeNull();
      });

      it('says when the node may not know it yet', async () => {
        node.newestBlock = Date.now() - 6 * 60_000;
        show();
        await search('nobody-yet');
        expect(line(FREE)).toBeInTheDocument();
        expect(line(/still catching up/)).toBeInTheDocument();
      });

      it('searches the library with the next Enter, not with a held one', async () => {
        show();
        type('tor');
        // Picked by hand, the name's row is no other than the first one.
        await press('ArrowDown');
        await press('ArrowUp');
        await enter();
        await enter({ repeat: true });
        expect(opened).toEqual([]);
        await enter();
        expect(opened).toEqual(['openAppsLibrarySearch tor']);
        expect(node.asked.filter((path) => path === '/names/tor')).toHaveLength(
          1
        );
      });
    });

    it('asks the node while the list is not there yet', async () => {
      node.register('Torq', 'WEBSITE', 'APP');
      show([]);
      await search('torq');
      expect(opened).toEqual(['addTab APP Torq']);
    });

    it('never calls a name free without an answer, and asks again', async () => {
      node.register('wallet');
      node.instead = { names: 'silent', APP: 'silent', WEBSITE: 'silent' };
      show();
      await search('wallet');
      expect(line(/Looking up the name/)).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(NAME_LOOKUP_LIMIT_MS));
      expect(line(/The node did not answer/)).toBeInTheDocument();
      expect(line(FREE)).toBeNull();
      expect(opened).toEqual([]);

      node.instead = {};
      await enter();
      expect(opened).toEqual(['openUserLookupDrawer wallet']);
    });

    describe('while the node is asked', () => {
      let answer: () => void;
      beforeEach(async () => {
        node.register('newcomer', 'APP');
        node.answersAfter = new Promise((resolve) => {
          answer = resolve;
        });
        show();
        await search('newcomer');
        expect(line(/Looking up the name/)).toBeInTheDocument();
      });
      const settle = () =>
        act(async () => {
          answer();
          await vi.advanceTimersByTimeAsync(10);
        });

      it('opens it with the answer', async () => {
        await settle();
        expect(opened).toEqual(['addTab APP newcomer']);
      });

      it.each([
        ['something else is typed', () => type('newcome')],
        [
          'the account is changed',
          () =>
            act(() => store.set(userInfoAtom, { address: 'Qother' } as never)),
        ],
        [
          'another node is chosen',
          () => act(() => nodeUrlChanged('http://other.test')),
        ],
        ['GO is locked', () => act(() => store.set(appLockedAtom, true))],
        ['the search is left', () => press('Escape')],
        ['another row is picked', () => press('ArrowDown')],
        [
          'GO leaves the screen',
          () => {
            vi.spyOn(document, 'hidden', 'get').mockReturnValueOnce(true);
            act(() => {
              document.dispatchEvent(new Event('visibilitychange'));
            });
          },
        ],
      ])('opens nothing once %s', async (_, happens) => {
        await happens();
        await settle();
        expect(opened).toEqual([]);
      });
    });

    it('goes by the same steps for qortal:// with only a name', async () => {
      node.register('wallet');
      show();
      await search('qortal://torq');
      expect(opened).toEqual(['addTab APP Torq']);
      await search('qortal://wallet');
      expect(opened).toEqual([
        'addTab APP Torq',
        'openUserLookupDrawer wallet',
      ]);
      await search('qortal://nobody-yet');
      expect(line("The name “nobody-yet” isn't registered yet")).not.toBeNull();
      await enter();
      expect(opened[2]).toBe('openAppsLibrarySearch nobody-yet');
    });

    it('takes a link that says what it wants at its word', async () => {
      show();
      await search('qortal://WEBSITE/Torq');
      expect(opened).toEqual(['addTab WEBSITE Torq']);
      await search('website/Torq');
      expect(opened).toEqual(['addTab WEBSITE Torq', 'addTab WEBSITE Torq']);
    });

    it('opens an address in the Explorer, and asks nothing', async () => {
      show();
      await search(ADDRESS);
      expect(opened).toEqual([`openUserLookupDrawer ${ADDRESS}`]);
      expect(node.asked).toEqual([]);
    });

    it('goes on with the name that one which looks like it stands for', async () => {
      node.register('Torq', 'APP');
      node.register('wallet');
      show();
      await search('t0rq');
      expect(opened).toEqual(['addTab APP Torq']);
      await search('wa11et');
      expect(opened[1]).toBe('openUserLookupDrawer wallet');

      // Its app is open: its tab, or a new one.
      showTabs([{ ...APP, tabId: 'here' }]);
      await search('t0rq');
      expect(opened[2]).toBe('setSelectedTab APP here');
      type('t0rq');
      await enter({ altKey: true });
      expect(opened[3]).toBe('addTab APP Torq');
    });

    it('takes a name with any sign in it as it is', async () => {
      node.register('%reset -f');
      show();
      await search('%reset -f');
      expect(node.asked).toContain('/names/%25reset%20-f');
      expect(opened).toEqual(['openUserLookupDrawer %reset -f']);
      node.register('and/or');
      await search('and/or');
      expect(opened[1]).toBe('openUserLookupDrawer and/or');
    });

    it('goes to its open tab, and with Alt opens a new one', async () => {
      show();
      showTabs([{ ...APP, tabId: 'here' }]);
      await search('torq');
      expect(opened).toEqual(['setSelectedTab APP here']);
      opened = [];
      type('torq');
      await enter({ altKey: true });
      expect(opened).toEqual(['addTab APP Torq']);
    });

    it('leaves the choice to the person who picks a row', async () => {
      node.register('wallet');
      show();
      type('wallet');
      // The next row: under the first, or over it with the field below.
      const [first] = document.querySelectorAll('[data-search-row]');
      const isUpward = first.getAttribute('data-search-row') !== 'name';
      await press(isUpward ? 'ArrowUp' : 'ArrowDown');
      expect(signedRow()).toHaveTextContent('Q-Wallets');
      await enter();
      expect(opened).toEqual(['addTab APP Q-Wallets']);
    });

    it('searches the library for words that can be no name', async () => {
      show();
      type('to');
      expect(document.querySelectorAll('[data-search-row="app"]')).toHaveLength(
        2
      );
      await enter();
      expect(opened).toEqual(['openAppsLibrarySearch to']);
      expect(node.asked).toEqual([]);
    });
  });
}
