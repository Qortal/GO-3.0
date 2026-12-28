import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTheme, ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../AppRating', () => ({ AppRating: () => null }));
vi.mock('../AppThumbnailAvatar', () => ({ AppThumbnailAvatar: () => null }));
vi.mock('../AppCard', async () => ({
  PublishedAppCard: (await import('../AppCard/PublishedAppCard'))
    .PublishedAppCard,
}));

import i18n from '../../../i18n/i18n';
import { publishEditTargetAtom } from '../../../atoms/appsAtoms';
import { userInfoAtom } from '../../../atoms/global';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { LIBRARY_WAIT_MS, MyAppsTab } from '../AppsLibrary/MyAppsTab';
import { unfinishedPublishAtom } from '../publishFormState';

const app = (name: string, service = 'APP', title = '') => ({
  name,
  service,
  created: 1,
  metadata: title ? { title } : undefined,
});
const LIBRARY = [
  app('alice', 'APP', 'Alice Notes'),
  app('alice', 'WEBSITE', 'Alice at home'),
  app('bob', 'APP', 'Bob Player'),
];

let store: ReturnType<typeof createStore>;
const setMode = vi.fn();
const onReload = vi.fn();
const names = (...list: string[]) =>
  new Response(JSON.stringify(list.map((name) => ({ name }))));

const page = (props: Partial<Parameters<typeof MyAppsTab>[0]> = {}) => (
  <Provider store={store}>
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>
        <MyAppsTab
          availableQapps={LIBRARY}
          isMobile
          myName="alice"
          onReload={onReload}
          setMode={setMode}
          {...props}
        />
      </I18nextProvider>
    </ThemeProvider>
  </Provider>
);
const show = async (props: Partial<Parameters<typeof MyAppsTab>[0]> = {}) => {
  const view = render(page(props));
  await act(async () => {});
  return view;
};
const press = (name: string | RegExp, within_ = screen) =>
  act(async () => {
    fireEvent.click(within_.getByRole('button', { name }));
  });
const part = (name: string) => screen.getByRole('region', { name });

describe('MyAppsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = createStore();
    store.set(userInfoAtom, { address: 'Qalice' } as any);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => names('alice'))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('lists only what the account published, apps and websites apart', async () => {
    await show();
    const apps = part('Your published apps');
    expect(within(apps).getByText('Alice Notes')).toBeInTheDocument();
    expect(within(apps).queryByText('Alice at home')).toBeNull();
    expect(
      within(part('Your published websites')).getByText('Alice at home')
    ).toBeInTheDocument();
    expect(screen.queryByText('Bob Player')).toBeNull();
  });

  it('opens the form for the app or website whose Update was pressed', async () => {
    await show();
    const sites = within(part('Your published websites'));
    await press('Update', sites as any);
    expect(store.get(publishEditTargetAtom)).toEqual({
      name: 'alice',
      service: 'WEBSITE',
    });
    expect(setMode).toHaveBeenCalledWith('publish');
  });

  it('opens the page of an app that is pressed', async () => {
    const opened = vi.fn();
    subscribeToEvent('selectedAppInfo', opened);
    await show();
    await press(/Alice Notes/);
    unsubscribeFromEvent('selectedAppInfo', opened);
    expect(opened.mock.calls[0][0].detail.data).toBe(LIBRARY[0]);
    expect(setMode).not.toHaveBeenCalled();
  });

  it('opens an empty form for a new app and a new website', async () => {
    await show();
    await press('Publish app');
    await press('Publish website');
    expect(setMode.mock.calls).toEqual([['publish-app'], ['publish-website']]);
    expect(store.get(publishEditTargetAtom)).toBeNull();
  });

  it('says so when nothing is published yet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => names('carol'))
    );
    await show();
    expect(
      screen.getByText("You haven't published any apps yet")
    ).toBeInTheDocument();
    expect(
      screen.getByText("You haven't published any websites yet")
    ).toBeInTheDocument();
  });

  it('tells a search without a match from having no apps', async () => {
    await show({ searchValue: 'at home' });
    expect(
      within(part('Your published apps')).getByText('No results')
    ).toBeInTheDocument();
    expect(screen.getByText('Alice at home')).toBeInTheDocument();
    expect(screen.queryByText(/haven't published/)).toBeNull();
  });

  it('leads to registering a name when the account has none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => names())
    );
    const register = vi.fn();
    subscribeToEvent('openRegisterName', register);
    await show();
    expect(
      screen.getByText('You need a Qortal name to publish')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish app' })).toBeNull();
    await press('Register name');
    unsubscribeFromEvent('openRegisterName', register);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no connection', () => Promise.reject(new Error('offline'))],
    ['an error', async () => new Response('{"error":1}', { status: 500 })],
    ['no list', async () => new Response('{"error":1}')],
  ])('never takes %s for having no name', async (_label, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.fn(answer);
    vi.stubGlobal('fetch', fetchMock);
    await show();
    expect(
      screen.getByText('Your apps could not be loaded')
    ).toBeInTheDocument();
    expect(screen.queryByText('You need a Qortal name to publish')).toBeNull();
    // Publishing something new doesn't need the list.
    expect(screen.getByRole('button', { name: 'Publish app' })).toBeEnabled();

    fetchMock.mockImplementation(async () => names('alice'));
    await press('Retry');
    expect(screen.getByText('Alice Notes')).toBeInTheDocument();
    expect(onReload).not.toHaveBeenCalled();
  });

  it('waits for the library before it says there is nothing', async () => {
    vi.useFakeTimers();
    const view = await show({ availableQapps: [] });
    expect(screen.queryByText(/haven't published/)).toBeNull();
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(LIBRARY_WAIT_MS);
    });
    expect(
      screen.getByText('Your apps could not be loaded')
    ).toBeInTheDocument();
    await press('Retry');
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();

    view.rerender(page());
    expect(screen.getByText('Alice Notes')).toBeInTheDocument();
  });

  it('keeps to the account that is signed in when an old answer comes late', async () => {
    let answerAlice: (response: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.includes('Qalice')
          ? new Promise<Response>((resolve) => {
              answerAlice = resolve;
            })
          : Promise.resolve(names('bob'))
      )
    );
    await show();
    await act(async () => {
      store.set(userInfoAtom, { address: 'Qbob' } as any);
    });
    expect(screen.getByText('Bob Player')).toBeInTheDocument();
    await act(async () => answerAlice(names('alice')));
    expect(screen.getByText('Bob Player')).toBeInTheDocument();
    expect(screen.queryByText('Alice Notes')).toBeNull();
  });

  it('leads back to a form that was left with input', async () => {
    const edit = { name: 'alice', service: 'APP' as const };
    store.set(unfinishedPublishAtom, {
      name: 'Alice Notes 2',
      service: 'APP',
      unsaved: true,
      publishing: false,
      mode: 'publish',
      edit,
    });
    await show();
    expect(screen.getByText('Alice Notes 2')).toBeInTheDocument();
    expect(
      screen.getByText('Not published yet. What you filled in is still here.')
    ).toBeInTheDocument();
    await press('Continue');
    expect(store.get(publishEditTargetAtom)).toEqual(edit);
    expect(setMode).toHaveBeenCalledWith('publish');
  });

  it('shows that a publish is still running', async () => {
    store.set(unfinishedPublishAtom, {
      name: '',
      service: 'WEBSITE',
      unsaved: true,
      publishing: true,
      mode: 'publish-website',
      edit: null,
    });
    await show();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(
      screen.getByText('Publishing. You can keep using Qortal GO.')
    ).toBeInTheDocument();
    await press('Show');
    expect(setMode).toHaveBeenCalledWith('publish-website');
  });
});
