import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { createTheme, ThemeProvider } from '@mui/material';
import { reticulumLegacyThreadsEnabledAtom } from '../../atoms/global';
import { ReticulumChatSettingsDialog } from './GroupList';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: 'en', dir: () => 'ltr' },
    }),
  };
});

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
}));

function renderDialog() {
  const store = createStore();
  store.set(reticulumLegacyThreadsEnabledAtom as any, false);
  return {
    store,
    ...render(
      <ThemeProvider theme={createTheme()}>
        <Provider store={store}>
          <ReticulumChatSettingsDialog open={true} onClose={() => {}} />
        </Provider>
      </ThemeProvider>
    ),
  };
}

beforeEach(() => {
  (window as any).sendMessage = vi.fn(async () => null);
});

afterEach(() => {
  cleanup();
  delete (window as any).sendMessage;
  vi.restoreAllMocks();
});

describe('ReticulumChatSettingsDialog — Threads section', () => {
  it('shows the Threads switch without a notice that Threads will be removed', () => {
    const { store } = renderDialog();
    const navButtons = screen.getAllByText('reticulum:settings.nav.threads');
    fireEvent.click(navButtons[navButtons.length - 1]);

    const threadsSwitch = screen.getByRole('checkbox', {
      name: 'reticulum:settings.legacy.toggle.aria',
    });
    expect(screen.queryByText('reticulum:settings.legacy.warning')).toBeNull();

    fireEvent.click(threadsSwitch);
    expect(store.get(reticulumLegacyThreadsEnabledAtom as any)).toBe(true);
  });
});
