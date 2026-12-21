import { act, cleanup, render } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_WINDOW_ATTR } from './HomeWindowStack';
import {
  goHomeLayoutStorageKey,
  updateGoHomeArrangement,
  withGoHomeHidden,
} from './goHomeArrangement';

// The English texts.
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));

// The Qortino card as Home gives it its windows: each part in the slot of
// its window, or the whole card in place without them.
const cardRenders = vi.fn();
vi.mock('../HomeQortinoWorkspaceCard', () => ({
  HomeQortinoWorkspaceCard: ({
    windows,
  }: {
    windows?: { qortino: HTMLElement | null; workspace: HTMLElement | null };
  }) => {
    cardRenders();
    if (!windows) return <div data-part="whole card" />;
    return (
      <>
        {windows.workspace
          ? createPortal(<div data-part="workspace" />, windows.workspace)
          : null}
        {windows.qortino
          ? createPortal(<div data-part="qortino" />, windows.qortino)
          : null}
      </>
    );
  },
}));
vi.mock('../HomeProfileCard', () => ({ HomeProfileCard: () => null }));
vi.mock('../HomeQuickToolsPad', () => ({ HomeQuickToolsPad: () => null }));
vi.mock('../HomeFeaturedApps', () => ({ HomeFeaturedApps: () => null }));
vi.mock('./InfoPreviewPanel', () => ({ InfoPreviewPanel: () => null }));
vi.mock('./HomeDesktopWalletActivity', () => ({
  HomeDesktopWalletActivity: () => null,
}));
vi.mock('./GoHomeWidgetWindow', () => ({ GoHomeWidgetWindowSlot: () => null }));
vi.mock('./GoHomeEditBar', () => ({
  GoHomeEditBar: () => null,
  GoHomeEditButton: () => null,
}));
vi.mock('../../Widgets/GroupsWidget', () => ({ GroupsWidget: () => null }));
vi.mock('../../Widgets/TorqFeedWindow', () => ({ TorqFeedWindow: () => null }));
vi.mock('../../Widgets/DashboardWidgetFrame', () => ({
  DashboardWidgetFrame: () => null,
}));
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
}));
vi.mock('../../../utils/events', () => ({
  executeEvent: vi.fn(),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));
vi.mock('../../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/platform')>()),
  isGoApp: () => true,
}));

import { HomeDesktop } from './HomeDesktop';

const ADDRESS = 'QHomeAddress';

const renderHome = () =>
  render(
    <JotaiProvider store={createStore()}>
      <ThemeProvider theme={createTheme()}>
        <HomeDesktop
          desktopViewMode="home"
          myAddress={ADDRESS}
          onOpenQortalLand={vi.fn()}
          onOpenSettings={vi.fn()}
          setDesktopViewMode={vi.fn()}
          setGroupSection={vi.fn()}
        />
      </ThemeProvider>
    </JotaiProvider>
  );

const homeWindow = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`[${HOME_WINDOW_ATTR}="${id}"]`);

const partsIn = (element: HTMLElement | null) =>
  Array.from(element?.querySelectorAll('[data-part]') ?? []).map((part) =>
    part.getAttribute('data-part')
  );

describe("Home on a phone: the hotkeys and Qortino's windows", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    cardRenders.mockClear();
  });

  it('shows the workspace and Qortino in windows of their own', () => {
    const { container } = renderHome();
    expect(partsIn(homeWindow(container, 'workspace'))).toEqual(['workspace']);
    expect(partsIn(homeWindow(container, 'qortino'))).toEqual(['qortino']);
    // One card, its parts in the windows, nothing elsewhere.
    expect(partsIn(container)).toEqual(['workspace', 'qortino']);
  });

  it('hides each window on its own', () => {
    const { container } = renderHome();
    act(() =>
      updateGoHomeArrangement(ADDRESS, (current) =>
        withGoHomeHidden(current, 'qortino', true)
      )
    );
    expect(homeWindow(container, 'qortino')).toBeNull();
    expect(partsIn(container)).toEqual(['workspace']);

    act(() =>
      updateGoHomeArrangement(ADDRESS, (current) =>
        withGoHomeHidden(
          withGoHomeHidden(current, 'qortino', false),
          'workspace',
          true
        )
      )
    );
    expect(homeWindow(container, 'workspace')).toBeNull();
    expect(partsIn(homeWindow(container, 'qortino'))).toEqual(['qortino']);
  });

  it('keeps a layout from before with the hotkeys window hidden as it was', () => {
    // Qortino was at the bottom of that window then.
    localStorage.setItem(
      goHomeLayoutStorageKey(ADDRESS),
      JSON.stringify({ v: 1, hidden: ['workspace'] })
    );
    const { container } = renderHome();
    expect(homeWindow(container, 'workspace')).toBeNull();
    expect(homeWindow(container, 'qortino')).toBeNull();
    // With neither window, no card runs.
    expect(cardRenders).not.toHaveBeenCalled();
  });
});
