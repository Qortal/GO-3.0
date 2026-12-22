import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { Activity, useState } from 'react';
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
// its window, or the whole card in place without them. Each part keeps a
// draft in its own state, as Qortino's question box does.
const cardRenders = vi.fn();
const Part = ({ name }: { name: string }) => {
  const [draft, setDraft] = useState('');
  return (
    <div data-part={name}>
      <input
        aria-label={`draft ${name}`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    </div>
  );
};
vi.mock('../HomeQortinoWorkspaceCard', () => ({
  HomeQortinoWorkspaceCard: ({
    windows,
  }: {
    windows?: { qortino: HTMLElement | null; workspace: HTMLElement | null };
  }) => {
    cardRenders();
    if (!windows) return <Part name="whole card" />;
    return (
      <>
        {windows.workspace
          ? createPortal(<Part name="workspace" />, windows.workspace)
          : null}
        {windows.qortino
          ? createPortal(<Part name="qortino" />, windows.qortino)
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

// Home in its section's <Activity>, as Group shows it, with the same props
// on each render.
const parkedHomeStore = createStore();
const parkedHomeTheme = createTheme();
const parkedHomeHandlers = {
  onOpenQortalLand: vi.fn(),
  onOpenSettings: vi.fn(),
  setDesktopViewMode: vi.fn(),
  setGroupSection: vi.fn(),
};
const homeInActivity = (mode: 'visible' | 'hidden') => (
  <JotaiProvider store={parkedHomeStore}>
    <ThemeProvider theme={parkedHomeTheme}>
      <Activity mode={mode}>
        <HomeDesktop
          desktopViewMode="home"
          myAddress={ADDRESS}
          {...parkedHomeHandlers}
        />
      </Activity>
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

  it('keeps both parts, and what they hold, while Home is parked', async () => {
    const view = render(homeInActivity('visible'));
    const before = Array.from(view.container.querySelectorAll('[data-part]'));
    expect(before.map((part) => part.getAttribute('data-part'))).toEqual([
      'workspace',
      'qortino',
    ]);
    fireEvent.change(view.getByLabelText('draft qortino'), {
      target: { value: 'what is QORT' },
    });

    await act(async () => {
      view.rerender(homeInActivity('hidden'));
    });
    // Still there while parked: a section swipe shows Home's last look.
    expect(view.container.querySelectorAll('[data-part]')).toHaveLength(2);

    await act(async () => {
      view.rerender(homeInActivity('visible'));
    });
    const after = Array.from(view.container.querySelectorAll('[data-part]'));
    expect(after).toHaveLength(2);
    expect(after.every((part, index) => part === before[index])).toBe(true);
    const draft = view.getByLabelText('draft qortino') as HTMLInputElement;
    expect(draft.value).toBe('what is QORT');
  });
});
