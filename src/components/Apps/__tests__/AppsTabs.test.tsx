import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

// Initialize i18n for tests
i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      core: {
        'tabs.official_apps': 'official apps',
        'tabs.community_apps': 'community apps',
        'tabs.categories': 'categories',
        'tabs.my_apps': 'my apps',
        'tabs.add_private': '+ private app',
        'tabs_home.tabs_and_pinned': 'tabs & pinned',
      },
    },
  },
  interpolation: {
    escapeValue: false,
  },
});

// Create a test theme
const theme = createTheme();

// Test wrapper component
const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <ThemeProvider theme={theme}>
    <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  </ThemeProvider>
);

import { AppsTabs, AppsLibraryTabValue } from '../AppsLibrary';
import { executeEvent } from '../../../utils/events';

const showTabs = (tabs: Record<string, unknown>[]) =>
  act(() => {
    executeEvent('setTabsToNav', { data: { tabs, selectedTab: null } });
  });

describe('AppsTabs', () => {
  it('renders all five tabs', () => {
    const mockOnTabChange = vi.fn();
    render(
      <TestWrapper>
        <AppsTabs currentTab="official" onTabChange={mockOnTabChange} />
      </TestWrapper>
    );

    expect(screen.getByText(/official apps/i)).toBeInTheDocument();
    expect(screen.getByText(/community apps/i)).toBeInTheDocument();
    expect(screen.getByText(/categories/i)).toBeInTheDocument();
    expect(screen.getByText(/my apps/i)).toBeInTheDocument();
    expect(screen.getByText(/\+ private app/i)).toBeInTheDocument();
  });

  it('highlights the current tab', () => {
    const mockOnTabChange = vi.fn();
    const { rerender } = render(
      <TestWrapper>
        <AppsTabs currentTab="official" onTabChange={mockOnTabChange} />
      </TestWrapper>
    );

    // The official tab should be selected
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');

    // Rerender with different tab
    rerender(
      <TestWrapper>
        <AppsTabs currentTab="community" onTabChange={mockOnTabChange} />
      </TestWrapper>
    );

    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  });

  it('calls onTabChange when clicking a tab', async () => {
    const user = userEvent.setup();
    const mockOnTabChange = vi.fn();
    render(
      <TestWrapper>
        <AppsTabs currentTab="official" onTabChange={mockOnTabChange} />
      </TestWrapper>
    );

    // Click on community tab
    const communityTab = screen.getByText(/community apps/i);
    await user.click(communityTab);

    expect(mockOnTabChange).toHaveBeenCalledWith('community');
  });

  it('calls onTabChange with correct tab value for each tab', async () => {
    const user = userEvent.setup();
    const mockOnTabChange = vi.fn();
    render(
      <TestWrapper>
        <AppsTabs currentTab="official" onTabChange={mockOnTabChange} />
      </TestWrapper>
    );

    // Click categories tab
    await user.click(screen.getByText(/categories/i));
    expect(mockOnTabChange).toHaveBeenLastCalledWith('categories');

    // Click my apps tab
    await user.click(screen.getByText(/my apps/i));
    expect(mockOnTabChange).toHaveBeenLastCalledWith('my-apps');

    // Click community tab (not clicking official since it's already selected and won't trigger onChange)
    await user.click(screen.getByText(/community apps/i));
    expect(mockOnTabChange).toHaveBeenLastCalledWith('community');

    // Verify total call count
    expect(mockOnTabChange).toHaveBeenCalledTimes(3);
  });

  it('supports all valid tab values', () => {
    const mockOnTabChange = vi.fn();
    const tabValues: AppsLibraryTabValue[] = [
      'official',
      'community',
      'categories',
      'my-apps',
      'private',
    ];

    tabValues.forEach((tabValue) => {
      const { unmount } = render(
        <TestWrapper>
          <AppsTabs currentTab={tabValue} onTabChange={mockOnTabChange} />
        </TestWrapper>
      );
      // Should render without errors (5 tabs: official, community, categories, my-apps, private)
      expect(screen.getAllByRole('tab').length).toBe(5);
      unmount();
    });
  });

  describe('on phones', () => {
    it('shows three buttons, the open tabs and pinned apps first', () => {
      render(
        <TestWrapper>
          <AppsTabs currentTab="home" isMobile onTabChange={vi.fn()} />
        </TestWrapper>
      );
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(3);
      expect(tabs[0]).toHaveTextContent(/tabs & pinned/i);
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
      expect(tabs[1]).toHaveTextContent(/official apps/i);
      expect(tabs[2]).toHaveTextContent(/community apps/i);
    });

    it('shows the number of open app tabs on the first button', () => {
      render(
        <TestWrapper>
          <AppsTabs currentTab="home" isMobile onTabChange={vi.fn()} />
        </TestWrapper>
      );
      const openTabs = screen.getAllByRole('tab')[0];
      expect(within(openTabs).queryByTestId('open-tabs-count')).toBeNull();

      // Q-Chat's tab lives on the Chat button, not here.
      showTabs([
        { tabId: 'a', service: 'APP', name: 'Q-Tube' },
        { tabId: 'b', service: 'APP', name: 'Q-Shop' },
        { tabId: 'q', service: 'INTERNAL', internal: 'q-chat' },
      ]);
      expect(within(openTabs).getByTestId('open-tabs-count')).toHaveTextContent(
        '2'
      );

      showTabs([]);
      expect(within(openTabs).queryByTestId('open-tabs-count')).toBeNull();
    });

    it('switches on tap and reports a tap on the current one', async () => {
      const user = userEvent.setup();
      const onTabChange = vi.fn();
      const onTabReselect = vi.fn();
      render(
        <TestWrapper>
          <AppsTabs
            currentTab="home"
            isMobile
            onTabChange={onTabChange}
            onTabReselect={onTabReselect}
          />
        </TestWrapper>
      );
      await user.click(screen.getByText(/community apps/i));
      expect(onTabChange).toHaveBeenCalledWith('community');
      await user.click(screen.getByText(/pinned/i));
      expect(onTabReselect).toHaveBeenCalledWith('home');
    });

    it('marks nothing on My apps, which is in the top bar', () => {
      render(
        <TestWrapper>
          <AppsTabs currentTab="my-apps" isMobile onTabChange={vi.fn()} />
        </TestWrapper>
      );
      screen
        .getAllByRole('tab')
        .forEach((tab) =>
          expect(tab).toHaveAttribute('aria-selected', 'false')
        );
    });

    it('marks nothing while search results show', () => {
      render(
        <TestWrapper>
          <AppsTabs
            currentTab="official"
            isMobile
            isSearchActive
            onTabChange={vi.fn()}
          />
        </TestWrapper>
      );
      screen
        .getAllByRole('tab')
        .forEach((tab) =>
          expect(tab).toHaveAttribute('aria-selected', 'false')
        );
    });
  });
});
