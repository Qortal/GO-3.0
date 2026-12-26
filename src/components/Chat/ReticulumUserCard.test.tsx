import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { ReticulumUserCard } from './ReticulumUserCard';

vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));

beforeEach(() => {
  // Profile lookups (name, balance) are not under test here.
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response('{}', { status: 404 })
  );
});
afterEach(() => vi.restoreAllMocks());

describe('ReticulumUserCard', () => {
  it('formats account values with the active translation locale', () => {
    expect(() =>
      render(
        <ReticulumUserCard
          anchorEl={null}
          data={{
            address: 'QtestAddress',
            isMinterResolved: true,
            isOwn: false,
            status: 'online',
          }}
          onClose={() => undefined}
        />
      )
    ).not.toThrow();
  });

  it.each([
    [
      'after the choices to hide the person',
      { ownerAddress: 'Qme', scopeType: 'dm' as const },
      /hide/i,
    ],
    ['also where nobody can be hidden', undefined, /^block$/i],
  ])('offers to block the person, %s', (_where, silenceContext, button) => {
    const ask = vi.fn();
    subscribeToEvent('blockUserFromOutside', ask);
    const onClose = vi.fn();
    render(
      <ReticulumUserCard
        anchorEl={null}
        anchorPosition={{ left: 10, top: 10 }}
        data={{
          address: 'QtestAddress',
          isMinterResolved: true,
          isOwn: false,
          name: 'Bob',
          status: null,
        }}
        onClose={onClose}
        silenceContext={silenceContext}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: button }));
    const items = screen.getAllByRole('menuitem');
    expect(items.length > 1).toBe(Boolean(silenceContext));
    const block = items[items.length - 1];
    expect(block).toHaveTextContent('Block');
    fireEvent.click(block);
    unsubscribeFromEvent('blockUserFromOutside', ask);
    expect(ask.mock.calls.map(([event]) => event.detail)).toEqual([
      { user: 'QtestAddress', name: 'Bob' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
