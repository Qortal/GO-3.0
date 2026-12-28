import { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-frame-component', () => ({
  useFrame: () => ({ window, document }),
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../Theme/ThemeContext', () => ({
  useThemeContext: () => ({ themeMode: 'dark' }),
}));
vi.mock('./useQappPublishWindowBridge', () => ({
  useQappPublishWindowBridge: () => undefined,
}));
const page = vi.hoisted(() => ({ path: '' }));
vi.mock('../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: () => ({
    path: page.path,
    history: { customQDNHistoryPaths: [], currentIndex: -1 },
    changeCurrentIndex: () => undefined,
    resetHistory: () => undefined,
  }),
}));
const node = vi.hoisted(() => ({ url: '' }));
const base = vi.hoisted(() => () => node.url);
vi.mock('../../App', () => ({ getBaseApiReact: base }));
vi.mock('../../utils/globalApi', () => ({ getBaseApiReact: base }));

import {
  beginPublishJob,
  finishPublishJob,
  notePublishRowPublished,
  resetPublishWindowForTests,
} from '../../qdn/publish/publishJobs';
import { executeEvent } from '../../utils/events';
import { nodeUrlChanged } from '../../utils/nodeUrlListeners';
import { AppViewer } from './AppViewer';

const PUBLIC = 'https://public.test';
const OWN = 'http://own.test:12391';
const TORQ = { tabId: 't1', service: 'APP', name: 'Torq' };

const open = (
  app: Record<string, unknown> = TORQ,
  { hide = false, isDevMode = false } = {}
) => {
  const choose = (url: string) => {
    node.url = url;
    nodeUrlChanged(url);
  };
  choose(PUBLIC);
  const ref = createRef<HTMLIFrameElement>();
  let shown = app;
  const ui = (hidden: boolean, onScreen = true) => (
    <AppViewer
      app={shown}
      hide={hidden}
      isDevMode={isDevMode}
      onScreen={onScreen}
      ref={ref}
    />
  );
  const view = render(ui(hide));
  return {
    address: () => document.querySelector('iframe')?.getAttribute('src') ?? '',
    choose: (url: string) => act(() => choose(url)),
    setHidden: (hidden: boolean) => view.rerender(ui(hidden)),
    goHome: () => view.rerender(ui(false, false)),
    comeBack: () => view.rerender(ui(false)),
    showAt: (url: string) => {
      shown = { ...shown, url };
      view.rerender(ui(hide));
    },
  };
};

beforeEach(() => {
  page.path = '';
});
afterEach(() => {
  cleanup();
  resetPublishWindowForTests();
});

describe('an open Q-App when another node is chosen', () => {
  it('is loaded again from that node, on the page it shows', () => {
    page.path = '/post/42';
    const app = open();
    expect(app.address()).toMatch(`${PUBLIC}/render/APP/Torq?`);
    app.choose(OWN);
    expect(app.address()).toMatch(`${OWN}/render/APP/Torq/post/42?`);
    app.choose(PUBLIC);
    expect(app.address()).toMatch(`${PUBLIC}/render/APP/Torq/post/42?`);
  });

  it('that is still loading opens the page it was opened with', () => {
    const app = open({ ...TORQ, path: 'post/7' });
    app.choose(OWN);
    expect(app.address()).toMatch(`${OWN}/render/APP/Torq/post/7?`);
  });

  it('stays as it is when only the key of the node changes', () => {
    const app = open();
    const before = app.address();
    app.choose(`${PUBLIC}/`);
    expect(app.address()).toBe(before);
  });

  it('waits in the background until it is opened', () => {
    const app = open(TORQ, { hide: true });
    app.choose(OWN);
    expect(app.address()).toMatch(PUBLIC);
    app.setHidden(false);
    expect(app.address()).toMatch(OWN);
  });

  it('is left alone when GO is back on its node by then', () => {
    const app = open(TORQ, { hide: true });
    const before = app.address();
    app.choose(OWN);
    app.choose(PUBLIC);
    app.setHidden(false);
    expect(app.address()).toBe(before);
  });

  it('waits on Home and in Chat until it is on screen again', () => {
    const app = open();
    app.goHome();
    app.choose(OWN);
    expect(app.address()).toMatch(PUBLIC);
    app.comeBack();
    expect(app.address()).toMatch(OWN);
  });

  describe('that publishes', () => {
    const publish = () => {
      let job = '';
      act(() => {
        job = beginPublishJob({
          tabId: 't1',
          appName: 'Torq',
          rows: [{ service: 'VIDEO', label: 'a.mp4', bytes: 10 }],
        });
      });
      return job;
    };

    it('hears how that went, and is loaded again when it is opened next', () => {
      const app = open();
      const job = publish();
      app.choose(OWN);
      app.goHome();
      app.comeBack();
      expect(app.address()).toMatch(PUBLIC);
      act(() => {
        notePublishRowPublished(job, 0);
        finishPublishJob(job);
      });
      // It may go on with its next publish now.
      expect(app.address()).toMatch(PUBLIC);
      app.goHome();
      app.comeBack();
      expect(app.address()).toMatch(OWN);
    });

    it('keeps what did not go through, until it is refreshed', () => {
      const app = open();
      const job = publish();
      act(() => finishPublishJob(job));
      app.choose(OWN);
      app.goHome();
      app.comeBack();
      expect(app.address()).toMatch(PUBLIC);
      act(() => executeEvent('refreshApp', { tabId: 't1' }));
      const refreshed = app.address();
      expect(refreshed).toMatch(OWN);
      // Once, and it follows the node again from then on.
      app.goHome();
      app.comeBack();
      expect(app.address()).toBe(refreshed);
      app.choose(PUBLIC);
      expect(app.address()).toMatch(PUBLIC);
    });

    it('follows the node again once a private app is built again', () => {
      const refreshFunc = vi.fn();
      const app = open({
        ...TORQ,
        isPreview: true,
        url: `${PUBLIC}/render/hash/abc`,
        refreshFunc,
      });
      const job = publish();
      act(() => finishPublishJob(job));
      app.choose(OWN);
      expect(refreshFunc).not.toHaveBeenCalled();
      // Its Refresh gives it a new address.
      app.showAt(`${OWN}/render/hash/def`);
      expect(refreshFunc).not.toHaveBeenCalled();
      app.choose(PUBLIC);
      expect(refreshFunc).toHaveBeenCalledTimes(1);
    });
  });

  it('is built again for the node when it is a private app', () => {
    const refreshFunc = vi.fn();
    const url = `${PUBLIC}/render/hash/abc`;
    const app = open({ ...TORQ, isPreview: true, url, refreshFunc });
    app.choose(OWN);
    expect(refreshFunc).toHaveBeenCalledTimes(1);
    expect(refreshFunc).toHaveBeenCalledWith('t1');
  });
});
