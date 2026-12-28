import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider } from 'jotai';
import enCore from '../../../i18n/locales/en/core.json';
import { capitalizeFirstChar } from '../../../i18n/processors';

i18n.use(capitalizeFirstChar as never).init({
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  resources: { en: { core: enCore } },
});

const mocks = vi.hoisted(() => ({
  canOpen: true,
  openZip: vi.fn(async (_file: File) => {}),
}));
vi.mock('../../Mobile/devMode/devModeApp', () => ({
  canOpenDevZips: () => mocks.canOpen,
}));
vi.mock('../../Mobile/devMode/useDevZipOpener', () => ({
  useDevZipOpener: () => ({ openZip: mocks.openZip }),
}));
// The form itself has its own tests: here it only says what it holds.
vi.mock('../AppPublish', () => ({
  AppPublish: (props: any) => {
    const [text, setText] = useState('');
    const [publishing, setPublishing] = useState(false);
    const name = props.initialName ?? '';
    useEffect(() => {
      props.onStatusChange({
        name,
        service: props.initialAppType,
        unsaved: !!text,
        publishing,
      });
    }, [name, publishing, text]);
    return (
      <div>
        <h1>{`form ${props.initialAppType} ${name || 'new'}`}</h1>
        <p>{props.isUpdate ? 'update' : 'new publish'}</p>
        <input
          aria-label="text"
          onChange={(event) => setText(event.target.value)}
          value={text}
        />
        <button onClick={props.onLeave}>Return</button>
        <button onClick={() => setPublishing(true)}>Start publishing</button>
        <button onClick={props.onDone}>Finish</button>
        {props.onTryOut && (
          <button onClick={() => props.onTryOut(new File([], 'a.zip'))}>
            Try
          </button>
        )}
      </div>
    );
  },
}));

import { PublishFormHost } from '../PublishFormHost';
import { unfinishedPublishAtom } from '../publishFormState';
import { publishEditTargetAtom } from '../../../atoms/appsAtoms';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';

let store: ReturnType<typeof createStore>;
let setMode: (mode: string) => void;
let setTabOpen: (open: boolean) => void;
let setOnScreen: (onScreen: boolean) => void;

/** The Apps window around the form, as far as it matters to it. */
const Apps = () => {
  const [mode, changeMode] = useState('library');
  const [tabOpen, changeTabOpen] = useState(false);
  const [onScreen, changeOnScreen] = useState(true);
  setMode = changeMode;
  setTabOpen = changeTabOpen;
  setOnScreen = changeOnScreen;
  useEffect(() => {
    const back = () => changeMode('library');
    subscribeToEvent('navigateBack', back);
    return () => unsubscribeFromEvent('navigateBack', back);
  }, []);
  return (
    <>
      <output>{mode}</output>
      <PublishFormHost
        categories={[]}
        contentHeight="100%"
        isLive={!tabOpen}
        isMobile
        isOnScreen={onScreen}
        mode={mode}
        myAddress="Qme"
        myName="me"
        setMode={changeMode}
      />
    </>
  );
};

const go = (mode: string, edit: { name: string } | null = null) =>
  act(() => {
    // What a press in My apps does.
    if (edit) store.set(publishEditTargetAtom, { ...edit, service: 'APP' });
    setMode(mode);
  });
// An open question hides the page behind it.
const mode = () => screen.getByRole('status', { hidden: true }).textContent;
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText('text'), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
/** Android's Back; true when something took it. */
const back = () => {
  const event = new Event(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};
const formShown = () => {
  const heading = screen.queryByText(/^form /);
  return !!heading &&
    !heading.closest('[style*="none"], .hidden') &&
    getComputedStyle(heading.parentElement!.parentElement!).display !== 'none'
    ? heading.textContent
    : null;
};
const question = () => screen.queryByRole('dialog');
const questionGone = () => waitFor(() => expect(question()).toBeNull());

describe('PublishFormHost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canOpen = true;
    store = createStore();
    render(
      <Provider store={store}>
        <ThemeProvider theme={createTheme()}>
          <I18nextProvider i18n={i18n}>
            <Apps />
          </I18nextProvider>
        </ThemeProvider>
      </Provider>
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens an update for its app, and a new publish for none', () => {
    go('publish', { name: 'MyApp' });
    expect(formShown()).toBe('form APP MyApp');
    expect(screen.getByText('update')).toBeInTheDocument();
    go('library');
    go('publish-website');
    expect(formShown()).toBe('form WEBSITE new');
    expect(screen.getByText('new publish')).toBeInTheDocument();
  });

  it('updates the app whose page it was opened from, and goes back there', () => {
    act(() => setMode('appInfo'));
    act(() =>
      executeEvent('updatePublishedApp', {
        data: { name: 'MyApp', service: 'WEBSITE' },
      })
    );
    expect(formShown()).toBe('form WEBSITE MyApp');
    expect(back()).toBe(true);
    expect(mode()).toBe('appInfo');

    // Opened from My apps, Return goes to the library again.
    go('library');
    go('publish', { name: 'MyApp' });
    expect(back()).toBe(true);
    expect(mode()).toBe('library');
  });

  it('never locks a new publish to the app updated before', async () => {
    go('publish', { name: 'MyApp' });
    // The update ends: its app opens in a tab over the form.
    await press('Finish');
    expect(mode()).toBe('library');
    expect(store.get(publishEditTargetAtom)).toBeNull();
    go('publish-website');
    expect(formShown()).toBe('form WEBSITE new');
  });

  it('goes back without asking when nothing was filled in', () => {
    go('publish-app');
    expect(back()).toBe(true);
    expect(question()).toBeNull();
    expect(mode()).toBe('library');
    expect(screen.queryByText(/^form /)).toBeNull();
    // Nothing is left of it to take a press.
    expect(back()).toBe(false);
  });

  it('asks before Back throws typed text away, and keeps it on Keep editing', async () => {
    go('publish-app');
    type('My app');
    expect(back()).toBe(true);
    expect(question()).toHaveTextContent('Leave without publishing?');
    expect(mode()).toBe('publish-app');
    await press('Keep editing');
    await questionGone();
    expect(screen.getByLabelText('text')).toHaveValue('My app');

    // Back answers the question with no as well.
    await press('Return');
    expect(question()).not.toBeNull();
    expect(back()).toBe(true);
    await questionGone();
    expect(formShown()).toBe('form APP new');
    expect(screen.getByLabelText('text')).toHaveValue('My app');
  });

  it('leaves on Discard, and starts empty the next time', async () => {
    go('publish-app');
    type('My app');
    await press('Return');
    await press('Discard');
    expect(mode()).toBe('library');
    expect(store.get(unfinishedPublishAtom)).toBeNull();
    go('publish-app');
    expect(screen.getByLabelText('text')).toHaveValue('');
  });

  it('keeps a form left for another screen, and leads back to it', () => {
    go('publish', { name: 'MyApp' });
    type('New title');
    // The Apps button: the library shows.
    go('library');
    expect(formShown()).toBeNull();
    const unfinished = store.get(unfinishedPublishAtom);
    expect(unfinished).toMatchObject({
      name: 'MyApp',
      unsaved: true,
      mode: 'publish',
      edit: { name: 'MyApp', service: 'APP' },
    });
    // Back is the library's now.
    expect(back()).toBe(false);

    go(unfinished!.mode, unfinished!.edit);
    expect(formShown()).toBe('form APP MyApp');
    expect(screen.getByLabelText('text')).toHaveValue('New title');
    expect(question()).toBeNull();
    expect(store.get(unfinishedPublishAtom)).toBeNull();
  });

  it('stays while an app is open over it', () => {
    go('publish-app');
    type('My app');
    act(() => {
      setMode('viewer');
      setTabOpen(true);
    });
    expect(formShown()).toBeNull();
    act(() => {
      setMode('publish-app');
      setTabOpen(false);
    });
    expect(screen.getByLabelText('text')).toHaveValue('My app');
  });

  it('takes no Back while another section is on screen', () => {
    go('publish-app');
    type('My app');
    act(() => setOnScreen(false));
    expect(back()).toBe(false);
    expect(question()).toBeNull();
  });

  it('asks before another publish replaces an unfinished one', async () => {
    go('publish', { name: 'MyApp' });
    type('New title');
    go('library');
    go('publish-website');
    expect(question()).toHaveTextContent(
      "The publish for MyApp isn't finished"
    );
    await press('Keep editing');
    await questionGone();
    expect(formShown()).toBe('form APP MyApp');
    expect(screen.getByLabelText('text')).toHaveValue('New title');

    go('library');
    go('publish-website');
    await press('Discard');
    await questionGone();
    expect(formShown()).toBe('form WEBSITE new');
    expect(screen.getByLabelText('text')).toHaveValue('');
  });

  it('lets a publish go on behind the library, and starts no second one', async () => {
    go('publish', { name: 'MyApp' });
    type('New title');
    await press('Start publishing');
    // Nothing is lost by leaving: no question.
    expect(back()).toBe(true);
    expect(question()).toBeNull();
    expect(mode()).toBe('library');
    expect(store.get(unfinishedPublishAtom)?.publishing).toBe(true);

    const notices: string[] = [];
    const onNotice = (event: any) => notices.push(event.detail.message);
    subscribeToEvent('openGlobalSnackBar', onNotice);
    go('publish-website');
    unsubscribeFromEvent('openGlobalSnackBar', onNotice);
    expect(formShown()).toBe('form APP MyApp');
    expect(notices).toEqual([
      expect.stringMatching(/^MyApp is still being published/),
    ]);
  });

  it('shows the form again after the zip was tried out', async () => {
    mocks.openZip.mockImplementation(async () => {
      setMode('viewer');
      setTabOpen(true);
    });
    go('publish-app');
    type('My app');
    await press('Try');
    expect(mocks.openZip).toHaveBeenCalledTimes(1);
    expect(formShown()).toBeNull();

    // The Apps button leaves the app: the form comes before the library.
    act(() => {
      setTabOpen(false);
      setMode('library');
    });
    expect(formShown()).toBe('form APP new');
    expect(screen.getByLabelText('text')).toHaveValue('My app');

    // Once only.
    go('library');
    expect(mode()).toBe('library');
  });

  it('does not come back by itself when the zip never opened', async () => {
    mocks.openZip.mockImplementation(async () => {});
    go('publish-app');
    type('My app');
    await press('Try');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    go('library');
    expect(mode()).toBe('library');
  });

  it('offers no trying out where zips can not be opened', () => {
    mocks.canOpen = false;
    go('publish-app');
    expect(screen.queryByRole('button', { name: 'Try' })).toBeNull();
  });
});
