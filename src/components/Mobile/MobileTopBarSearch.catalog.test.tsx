import { cleanup, render, waitFor } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { availableQappsAtom } from '../../atoms/appsAtoms';
import { MobileTopBarSearch } from './MobileTopBarSearch';

vi.mock('../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));

// What the node's search answers. Q-Blog was just updated, so Core's search
// cache lists it with the identifier "default".
const SEARCH: Record<string, unknown[]> = {
  APP: [
    { name: 'Q-Tube', service: 'APP' },
    { name: 'Q-Blog', service: 'APP', identifier: 'default', size: 7 },
    { name: 'Q-Mail', service: 'APP', identifier: 'attachment' },
  ],
  WEBSITE: [{ name: 'Q-Blog', service: 'WEBSITE', identifier: 'default' }],
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        SEARCH[new URL(url).searchParams.get('service') ?? ''] ?? [],
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Opened before the Apps library has filled the list, the top-bar search
// reads the library itself.
describe('MobileTopBarSearch catalog', () => {
  it('keeps an app Core reports with the identifier "default", without it', async () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <MobileTopBarSearch
          activeTabUrl=""
          expanded
          onExpandedChange={vi.fn()}
        />
      </Provider>
    );
    await waitFor(() =>
      expect(store.get(availableQappsAtom)).toEqual([
        { name: 'Q-Tube', service: 'APP' },
        { name: 'Q-Blog', service: 'APP', size: 7 },
        { name: 'Q-Blog', service: 'WEBSITE' },
      ])
    );
  });
});
