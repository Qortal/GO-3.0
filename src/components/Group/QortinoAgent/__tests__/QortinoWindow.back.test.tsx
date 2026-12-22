import { act, render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import i18n from 'i18next';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_BACK_EVENT } from '../../../../bridge/capacitorBridge';
import { QortinoAgentSheet } from '../QortinoAgentSheet';
import { QortinoAnswerReportDialog } from '../QortinoAnswerReportDialog';
import { QortinoChatHistoryDrawer } from '../QortinoChatHistoryDrawer';

vi.mock('../../../../qortinoAgent/store', () => ({
  loadInstallState: vi.fn(async () => ({ installed: false })),
  saveInstallState: vi.fn(async () => undefined),
}));
vi.mock('../../../../qortinoAgent/modelSession', () => ({
  ensureQortinoModel: vi.fn(async () => undefined),
}));
// The download screen: what it shows is not the point here.
vi.mock('../QortinoAgentGate', () => ({
  QortinoAgentGate: () => <div>download screen</div>,
}));
vi.mock('../QortinoSettingsSection', () => ({
  QortinoSettingsSection: () => null,
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { core: {} } },
  interpolation: { escapeValue: false },
});

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

const wrap = (node: React.ReactNode) => (
  <JotaiProvider store={createStore()}>
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>{node}</I18nextProvider>
    </ThemeProvider>
  </JotaiProvider>
);

describe("Android Back in Qortino's window", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('closes the window instead of sending GO to the background', async () => {
    const onClose = vi.fn();
    const view = render(wrap(<QortinoAgentSheet open onClose={onClose} />));
    await screen.findByText('download screen');

    expect(pressBack()).toBe(true);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    // Closed (or parked while a Q-App shows): Back is not its own.
    view.rerender(wrap(<QortinoAgentSheet open={false} onClose={onClose} />));
    expect(pressBack()).toBe(false);
  });

  it('closes the chat list before the window', async () => {
    const onCloseDrawer = vi.fn();
    const onCloseWindow = vi.fn();
    render(
      wrap(
        <>
          <QortinoAgentSheet open onClose={onCloseWindow} />
          <QortinoChatHistoryDrawer
            open
            onClose={onCloseDrawer}
            sessions={[]}
            activeId={null}
            onNewChat={vi.fn()}
            onSelect={vi.fn()}
            onRename={vi.fn()}
            onTogglePin={vi.fn()}
            onDelete={vi.fn()}
            install={{ installed: false }}
            hasChats={false}
            onDeleteAllChats={vi.fn()}
            onRemoveQortino={vi.fn(async () => undefined)}
          />
        </>
      )
    );
    await screen.findByText('download screen');

    expect(pressBack()).toBe(true);
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);
    expect(onCloseWindow).not.toHaveBeenCalled();
  });

  it('closes the answer report before the window', async () => {
    const onCloseReport = vi.fn();
    const onCloseWindow = vi.fn();
    render(
      wrap(
        <>
          <QortinoAgentSheet open onClose={onCloseWindow} />
          <QortinoAnswerReportDialog
            open
            payload={{ question: 'q', answer: 'a', model: 'm' }}
            onClose={onCloseReport}
          />
        </>
      )
    );
    await screen.findByText('download screen');

    expect(pressBack()).toBe(true);
    expect(onCloseReport).toHaveBeenCalledTimes(1);
    expect(onCloseWindow).not.toHaveBeenCalled();
  });
});
