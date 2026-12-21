import { Activity, createContext, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Preview renders (the preview and its card), counted through the
// translation hook each of them calls once per render. A fixed one: the
// real hook sets its (same) t again on every show, a cost of every
// translated component and not of these.
const { previewRenders, translation } = vi.hoisted(() => {
  const t = (key: string) => key.split(':').pop();
  return {
    previewRenders: { count: 0 },
    translation: { t, i18n: { language: 'en' }, ready: true },
  };
});

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => {
    previewRenders.count += 1;
    return translation;
  },
}));
vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background', () => ({ getFee: vi.fn() }));
vi.mock('../../i18n/i18n', () => ({
  default: { t: (key: string) => key },
}));
vi.mock('../Group/ReticulumGroupAbout', () => ({
  getReticulumGroupMetadata: vi.fn(async () => ({
    groupId: 42,
    groupName: 'Hikers',
    isOpen: true,
  })),
}));

import {
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  userInfoAtom,
} from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import { getReticulumGroupMetadata } from '../Group/ReticulumGroupAbout';
import { ReticulumEventLinkPreviews } from './ReticulumEventLinkPreview';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ME = `Q${'M'.repeat(33)}`;
const EVENT_LINK =
  'qortal://use-group/action-calendar/groupid-42/eventid-14f883c2-6636-4b18-8f4b-bfd6f6f6e07c';

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

// A link to a group the reader is not in, inside the phone's parked Chat
// section: only the <Activity> renders on a hide or show, with the same
// element.
const renderParked = () => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  store.set(userInfoAtom, { address: ME });
  store.set(memberGroupsLoadedAddressAtom, ME as never);
  const preview = <ReticulumEventLinkPreviews source={EVENT_LINK} />;
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{preview}</Activity>;
  };
  const view = render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <Section />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  return {
    ...view,
    store,
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
  };
};

describe('an event link preview parked in the Chat section', () => {
  beforeEach(() => {
    previewRenders.count = 0;
    vi.mocked(getReticulumGroupMetadata).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps the source group's card on a show, with no skeleton, load or render", async () => {
    const { container, hide, show } = renderParked();
    await flush();
    expect(screen.getByText('calendar.eventUnavailable')).toBeInTheDocument();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(1);

    hide();
    const rendersWhileHidden = previewRenders.count;
    show();
    expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    await flush();

    expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    expect(screen.getByText('calendar.eventUnavailable')).toBeInTheDocument();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(1);
    expect(previewRenders.count).toBe(rendersWhileHidden);
  });

  it('loads the group again on a show after its load failed', async () => {
    // The node didn't answer: GO's metadata reader says so instead of
    // throwing.
    vi.mocked(getReticulumGroupMetadata).mockResolvedValueOnce({
      groupId: 42,
      __reticulumGroupLoadError: true,
    } as never);
    const { hide, show } = renderParked();
    await flush();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(1);

    hide();
    show();
    await flush();

    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(2);
    expect(screen.getByText('calendar.eventUnavailable')).toBeInTheDocument();

    // Loaded now: the next show loads nothing.
    hide();
    show();
    await flush();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(2);
  });

  it('follows a join made while hidden', async () => {
    const { hide, show, store } = renderParked();
    await flush();

    hide();
    act(() => store.set(memberGroupsAtom, [{ groupId: 42 }] as never));
    show();
    await flush();

    // A member now: the event itself is asked for (this test has no
    // calendar, so it says the preview is unavailable).
    expect(
      screen.queryByText('calendar.eventUnavailable')
    ).not.toBeInTheDocument();
    expect(screen.getByText('Event preview unavailable')).toBeInTheDocument();
  });
});
