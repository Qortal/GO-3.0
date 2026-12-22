import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../hooks/useAppRatings', () => ({
  useAppRating: () => ({
    containerRef: () => {},
    rating: null,
    refresh: vi.fn(async () => {}),
  }),
}));
vi.mock('./MobileTabsOverlay.shared', () => ({
  TabAvatar: () => null,
  colorFor: () => '#5b8def',
}));
const details = vi.hoisted(() => ({
  next: null as null | Record<string, unknown>,
}));
vi.mock('./fetchTabAppDetails', () => ({
  fetchTabAppDetails: vi.fn(async () => details.next),
}));

import { MobileTabAppDetailsDialog } from './MobileTabAppDetailsDialog';
import type { OpenTab } from './useOpenTabs';

const showDetails = async (
  tab: OpenTab,
  fetched: Record<string, unknown>,
  onOpenTabOptions?: (tab: OpenTab) => void
) => {
  details.next = fetched;
  render(
    <ThemeProvider theme={createTheme()}>
      <MobileTabAppDetailsDialog
        displayTitle="Title"
        onClose={vi.fn()}
        onOpenTabOptions={onOpenTabOptions}
        open
        tab={tab}
      />
    </ThemeProvider>
  );
  await screen.findByText('core:description');
};

const DETAILS = {
  description: '',
  primaryName: '',
  qortalName: '',
  service: 'APP',
  title: 'Title',
};

describe('MobileTabAppDetailsDialog', () => {
  it("names a built-in tab in the user's language", async () => {
    await showDetails({ tabId: 'q', internal: 'q-chat' } as OpenTab, {
      ...DETAILS,
      isInternal: true,
      service: 'INTERNAL',
    });

    expect(
      screen.getByText('core:tabs_home.built_in_tab_short')
    ).toBeInTheDocument();
    expect(screen.queryByText(/Built-in Qortal GO tab/)).toBeNull();
  });

  it('does not call an app without a name a built-in tab', async () => {
    await showDetails({ tabId: 'a', service: 'APP' } as OpenTab, {
      ...DETAILS,
      isInternal: false,
    });

    expect(screen.queryByText('core:tabs_home.built_in_tab_short')).toBeNull();
    expect(screen.queryByText(/Built-in Qortal GO tab/)).toBeNull();
  });

  it("labels the tab options button in the user's language", async () => {
    await showDetails(
      { tabId: 'a', service: 'APP', name: 'Q-Tube' } as OpenTab,
      { ...DETAILS, isInternal: false, qortalName: 'Q-Tube' },
      vi.fn()
    );

    expect(screen.getByText('core:tabs_home.tab_options')).toBeInTheDocument();
    expect(screen.queryByText('Tab options')).toBeNull();
  });
});
