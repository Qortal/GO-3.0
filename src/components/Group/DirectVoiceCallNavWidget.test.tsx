import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import { infoSnackGlobalAtom, userInfoAtom } from '../../atoms/global';
import i18n, { ensureLanguageLoaded } from '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import { executeEvent } from '../../utils/events';
import { DirectVoiceCallNavWidget } from './DirectVoiceCallNavWidget';

const initiateCall = vi.hoisted(() => vi.fn());
vi.mock('../../context/VoiceCallContext', () => ({
  useVoiceCallContext: () => ({ callState: 'idle', initiateCall }),
}));
vi.mock('../../contexts/CallSwitchGuardContext', () => ({
  useCallSwitchGuard: () => ({ confirmCallSwitch: vi.fn(async () => true) }),
}));
vi.mock('./groupApi', () => ({ getPrimaryNameForAvatar: vi.fn() }));

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

it('says in the user’s language that only friends can be called', async () => {
  const store = createStore();
  store.set(userInfoAtom, { address: 'Qme', publicKey: 'key' });
  render(
    <Provider store={store}>
      <ThemeProvider theme={darkTheme}>
        <DirectVoiceCallNavWidget />
      </ThemeProvider>
    </Provider>
  );
  await act(async () => {
    await ensureLanguageLoaded('de');
    await i18n.changeLanguage('de');
  });
  await act(async () => {
    executeEvent('startReticulumDirectVoiceCall', { address: 'Qpeer' });
  });
  expect((store.get(infoSnackGlobalAtom) as any)?.message).toBe(
    'Füge diesen Benutzer als Freund hinzu, bevor du anrufst'
  );
  expect(initiateCall).not.toHaveBeenCalled();
});
