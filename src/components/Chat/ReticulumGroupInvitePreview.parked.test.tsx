import { Activity, createContext, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Card renders, counted through the avatar hook it calls once per render.
// A fixed translation hook: the real one sets its (same) t again on every
// show, a cost of every translated component and not of this card.
const { cardRenders, translation } = vi.hoisted(() => {
  const t = (key: string) => key.split(':').pop();
  return {
    cardRenders: { count: 0 },
    translation: { t, i18n: { language: 'en' }, ready: true },
  };
});

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => translation,
}));

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background', () => ({ getFee: vi.fn() }));
vi.mock('../Group/ReticulumGroupAbout', () => ({
  getReticulumGroupMetadata: vi.fn(async () => ({
    groupId: 7,
    groupName: 'Seven',
    isOpen: true,
    memberCount: 3,
  })),
}));
vi.mock('../Group/groupApi', () => ({ getNameInfo: vi.fn(async () => '') }));
vi.mock('../../lib/qdnAvatars', () => ({
  useQdnGroupAvatar: () => {
    cardRenders.count += 1;
    return { src: '' };
  },
}));
vi.mock('../Group/ReticulumGroupLevel', () => ({
  GroupScoreBadge: () => null,
}));
vi.mock('../Group/reticulumGroupScore', () => ({
  getReticulumGroupScoreColor: () => '#000',
  useReticulumGroupScore: () => null,
}));

import { memberGroupsAtom } from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import { getReticulumGroupMetadata } from '../Group/ReticulumGroupAbout';
import { ReticulumGroupInvitePreviews } from './ReticulumGroupInvitePreview';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

// The card inside the phone's parked Chat section: only the <Activity>
// renders on a hide or show, with the same element.
const renderParked = () => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  const card = (
    <ReticulumGroupInvitePreviews source="qortal://use-group/action-join/groupid-7" />
  );
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{card}</Activity>;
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

describe('a chat invite card parked in the Chat section', () => {
  beforeEach(() => {
    window.localStorage.clear();
    cardRenders.count = 0;
    vi.mocked(getReticulumGroupMetadata).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('comes back as it was, with no skeleton, load or render', async () => {
    const { container, hide, show } = renderParked();
    expect(await screen.findByText('Seven')).toBeInTheDocument();
    await flush();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(1);

    hide();
    const rendersWhileHidden = cardRenders.count;
    show();
    // The first frame after the show, and once anything pending ran.
    expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    await flush();

    expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    expect(screen.getByText('Seven')).toBeInTheDocument();
    expect(getReticulumGroupMetadata).toHaveBeenCalledTimes(1);
    expect(cardRenders.count).toBe(rendersWhileHidden);
  });

  it('still shows a membership that changed while hidden', async () => {
    const { hide, show, store } = renderParked();
    expect(await screen.findByText('Seven')).toBeInTheDocument();
    await flush();

    hide();
    act(() => store.set(memberGroupsAtom, [{ groupId: 7 }] as never));
    show();
    await flush();

    expect(screen.getByText('invite.joined')).toBeInTheDocument();
  });
});
