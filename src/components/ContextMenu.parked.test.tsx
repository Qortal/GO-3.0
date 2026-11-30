import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import { createInstance } from 'i18next';
import { Provider, createStore } from 'jotai';
import { Activity, createContext, useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { darkTheme } from '../styles/theme-dark';

// The menu draws its snackbar on every render, so that counts its renders.
const { menuRenders } = vi.hoisted(() => ({ menuRenders: { count: 0 } }));

vi.mock('../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('./Snackbar/Snackbar', () => ({
  CustomizedSnackbars: () => {
    menuRenders.count += 1;
    return null;
  },
}));
vi.mock('./Group/ReticulumGroupAbout', () => ({
  openReticulumGroupAbout: vi.fn(),
}));
vi.mock('./Group/reticulumGroupScore', () => ({
  useReticulumGroupScore: () => null,
}));

import { mutedGroupsAtom } from '../atoms/global';
import { ContextMenu } from './ContextMenu';

const i18n = createInstance();
void i18n.init({ lng: 'en', resources: { en: {} } });

// A group row: it keeps what the menu reports, as GroupItem does.
const renderParkedRow = () => {
  const store = createStore();
  const reports: boolean[] = [];
  const Row = () => {
    const [menuOpen, setMenuOpen] = useState(false);
    const reportMenuOpen = useCallback((open: boolean) => {
      reports.push(open);
      setMenuOpen(open);
    }, []);
    return (
      <>
        <span data-testid="row-menu-open">{String(menuOpen)}</span>
        <ContextMenu
          groupId="12"
          getUserSettings={async () => null}
          myAddress="QMe"
          onMenuOpenChange={reportMenuOpen}
          // As in GroupItem: no channel or avatar actions.
          onChangeAvatar={undefined}
          onCreateCategory={undefined}
          onCreateChannel={undefined}
          onOpenHiddenUsers={undefined}
        >
          <span>Painters</span>
        </ContextMenu>
      </>
    );
  };
  const row = <Row />;
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{row}</Activity>;
  };
  render(
    <I18nextProvider i18n={i18n}>
      <Provider store={store}>
        <ThemeProvider theme={darkTheme}>
          <Section />
        </ThemeProvider>
      </Provider>
    </I18nextProvider>
  );
  return {
    store,
    reports,
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
  };
};

describe('ContextMenu parked in the Chat section', () => {
  afterEach(() => {
    cleanup();
    menuRenders.count = 0;
  });

  it('tells the row nothing until the menu opens', () => {
    const { reports } = renderParkedRow();
    expect(reports).toEqual([]);
  });

  it('does not render or report again on a show with nothing changed', async () => {
    const { reports, hide, show } = renderParkedRow();
    // Let the pinned-groups read on mount settle first.
    await act(async () => undefined);
    hide();
    const rendersWhileHidden = menuRenders.count;
    show();
    await act(async () => undefined);

    expect(menuRenders.count).toBe(rendersWhileHidden);
    expect(reports).toEqual([]);
  });

  it('shows a mute changed while hidden', () => {
    const { store, hide, show } = renderParkedRow();
    hide();
    act(() => store.set(mutedGroupsAtom, ['12'] as any));
    const rendersWhileHidden = menuRenders.count;
    show();
    expect(menuRenders.count).toBeGreaterThan(rendersWhileHidden);
  });

  it('reports a menu left open as open again once shown', () => {
    const { reports, hide, show } = renderParkedRow();
    fireEvent.contextMenu(screen.getByText('Painters'));
    expect(reports).toEqual([true]);
    expect(screen.getByTestId('row-menu-open').textContent).toBe('true');

    // Hiding tells the row the menu went away; the menu itself stays open.
    hide();
    expect(reports).toEqual([true, false]);
    show();

    expect(reports).toEqual([true, false, true]);
    expect(screen.getByTestId('row-menu-open').textContent).toBe('true');
  });
});
