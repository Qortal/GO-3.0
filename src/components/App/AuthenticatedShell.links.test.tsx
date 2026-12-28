import { useEffect } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { opened } = vi.hoisted(() => ({ opened: [] as string[] }));

// Group stands in for the screens a link opens in: like them it listens only
// while it is mounted.
vi.mock('../Group/Group', async () => {
  const { subscribeToEvent, unsubscribeFromEvent } =
    await import('../../utils/events');
  return {
    Group: () => {
      useEffect(() => {
        const onOpen = (event: Event) => {
          const { service, name } = (event as CustomEvent).detail.data;
          opened.push(`${event.type} ${service}/${name}`);
        };
        subscribeToEvent('addTab', onOpen);
        subscribeToEvent('openAppPage', onOpen);
        return () => {
          unsubscribeFromEvent('addTab', onOpen);
          unsubscribeFromEvent('openAppPage', onOpen);
        };
      }, []);
      return null;
    },
  };
});
vi.mock('../Group/ReticulumGroupAbout', () => ({
  ReticulumGroupAboutModal: () => null,
}));
vi.mock('../Profile', () => ({ AuthenticatedProfile: () => null }));

import { PENDING_DEEP_LINK_TTL_MS } from '../../lib/appLock';
import {
  clearPendingPaymentRequest,
  handleQortalDeepLink,
} from '../../utils/paymentLink';
import { AuthenticatedShell } from './AuthenticatedShell';

const Shell = AuthenticatedShell as React.ComponentType;

const signIn = async () => {
  const shell = render(<Shell />);
  await act(async () => void vi.runAllTimers());
  return shell;
};

describe('a link to a Q-App, website or app page from outside GO', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    opened.length = 0;
  });

  afterEach(async () => {
    cleanup();
    // Hand over whatever a test left waiting.
    await signIn();
    cleanup();
    clearPendingPaymentRequest();
    vi.useRealTimers();
  });

  it.each([
    ['qortal://APP/Q-Tube', 'addTab APP/Q-Tube'],
    ['https://qortal.link/WEBSITE/REON', 'addTab WEBSITE/REON'],
    ['qortal://use-app-page/APP/Q-Blog', 'openAppPage APP/Q-Blog'],
  ])('%s waits for the login', async (link, expected) => {
    expect(handleQortalDeepLink(link)).toBe(true);
    vi.runAllTimers();
    expect(opened).toEqual([]);

    await signIn();
    expect(opened).toEqual([expected]);
  });

  it('opens once, though a cold start hands it over twice', async () => {
    handleQortalDeepLink('qortal://APP/Q-Tube');
    handleQortalDeepLink('qortal://APP/Q-Tube');
    const shell = await signIn();
    expect(opened).toEqual(['addTab APP/Q-Tube']);

    // Not again for the next login.
    shell.unmount();
    await signIn();
    expect(opened).toEqual(['addTab APP/Q-Tube']);
  });

  it('opens at once while somebody is signed in', async () => {
    const shell = await signIn();
    handleQortalDeepLink('qortal://APP/Q-Tube');
    expect(opened).toEqual(['addTab APP/Q-Tube']);

    // Signed out, a link waits again.
    shell.unmount();
    handleQortalDeepLink('qortal://WEBSITE/REON');
    await signIn();
    expect(opened).toEqual(['addTab APP/Q-Tube', 'addTab WEBSITE/REON']);
  });

  it('gives way to a newer link of any kind', async () => {
    handleQortalDeepLink('qortal://APP/Q-Tube');
    handleQortalDeepLink('qortal://WEBSITE/REON');
    (await signIn()).unmount();
    expect(opened).toEqual(['addTab WEBSITE/REON']);

    handleQortalDeepLink('qortal://APP/Q-Tube');
    handleQortalDeepLink('qortal://pay?recipient=Alice&amount=5');
    await signIn();
    expect(opened).toEqual(['addTab WEBSITE/REON']);
  });

  it('is dropped when nobody signs in for too long', async () => {
    handleQortalDeepLink('qortal://APP/Q-Tube');
    vi.advanceTimersByTime(PENDING_DEEP_LINK_TTL_MS + 1);
    await signIn();
    expect(opened).toEqual([]);
  });
});
