import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQappRequestLockGate } from '../../lib/appLockQappGate';
import type { LineApp, LineMessage } from './appLine';
import { createFrameLine, useFrameLine } from './frameLine';

const NODE = 'http://node.test';
const APP: LineApp = { tabId: 'tab-1', service: 'APP', name: 'Q-Tube' };

/** A frame at an address, as a viewer has it in the page. */
const frameAt = (src: string) => {
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const at = { src };
  Object.defineProperty(iframe, 'src', { get: () => at.src });
  return { iframe, at };
};

/** Something said to the window the frames stand in. */
const say = ({
  data = { action: 'WHICH_UI', requestedHandler: 'UI' },
  origin = NODE,
  source,
  ports = [],
  to = window,
}: {
  data?: unknown;
  origin?: string;
  source: unknown;
  ports?: unknown[];
  to?: Window;
}) => {
  const event = new MessageEvent('message', {
    data,
    origin,
    source: source as Window,
  });
  Object.defineProperty(event, 'ports', { value: ports });
  to.dispatchEvent(event);
};

describe('the line to an app in a frame', () => {
  let own: ReturnType<typeof frameAt>;
  let heard: LineMessage[];
  let stop: () => void;
  let line: ReturnType<typeof createFrameLine>;

  beforeEach(() => {
    own = frameAt(`${NODE}/render/APP/Q-Tube?theme=dark`);
    heard = [];
    line = createFrameLine({
      app: APP,
      frame: () => own.iframe,
      frameWindow: window,
    });
    stop = line.listen((message) => heard.push(message));
  });

  afterEach(() => {
    stop();
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
  });

  describe('hears', () => {
    it("the app's own page, as it said it", () => {
      const data = { action: 'GET_BALANCE', requestedHandler: 'UI' };
      say({ data, source: own.iframe.contentWindow });
      expect(heard).toHaveLength(1);
      expect(heard[0].data).toEqual(data);
    });

    it('no other app, though it has the same origin and says it is this one', () => {
      const other = frameAt(`${NODE}/render/APP/Other`);
      say({
        data: {
          action: 'SEND_COIN',
          requestedHandler: 'UI',
          ...APP,
          app: APP,
          appInfo: APP,
          origin: NODE,
          source: 'Q-Tube',
        },
        source: other.iframe.contentWindow,
      });
      expect(heard).toEqual([]);
    });

    it("no frame inside the app's page", () => {
      const inner = own.iframe.contentDocument?.createElement('iframe');
      own.iframe.contentDocument?.body.appendChild(inner as Node);
      expect(inner?.contentWindow).toBeTruthy();
      say({ source: inner?.contentWindow });
      expect(heard).toEqual([]);
    });

    it('neither GO itself nor a message from nowhere', () => {
      say({ source: window });
      say({ source: null });
      expect(heard).toEqual([]);
    });

    it('no page from another address in its frame', () => {
      for (const origin of [
        'http://evil.test',
        'https://node.test',
        'http://node.test:81',
        'http://node.test.evil.test',
        'null',
        '',
      ]) {
        say({ origin, source: own.iframe.contentWindow });
      }
      expect(heard).toEqual([]);
    });

    it.each(['', 'about:blank', 'data:text/html,x', 'javascript:void 0'])(
      'nothing while its frame has %j for an address',
      (src) => {
        own.at.src = src;
        for (const origin of [NODE, 'null', '']) {
          say({ origin, source: own.iframe.contentWindow });
        }
        expect(heard).toEqual([]);
        expect(line.isOpen()).toBe(false);
      }
    );

    it('the new address once GO opened one, and the old one no longer', () => {
      own.at.src = 'https://other-node.test/render/APP/Q-Tube';
      say({ source: own.iframe.contentWindow });
      expect(heard).toEqual([]);
      say({
        origin: 'https://other-node.test',
        source: own.iframe.contentWindow,
      });
      expect(heard).toHaveLength(1);
    });

    it('nothing once its frame is gone', () => {
      const source = own.iframe.contentWindow;
      own.iframe.remove();
      Object.defineProperty(own.iframe, 'contentWindow', { value: null });
      say({ source });
      say({ source: null });
      expect(heard).toEqual([]);
      expect(line.isOpen()).toBe(false);
    });

    it('nothing while its viewer has no frame', () => {
      const none = createFrameLine({
        app: APP,
        frame: () => null,
        frameWindow: window,
      });
      const stopNone = none.listen((message) => heard.push(message));
      stop();
      say({ source: own.iframe.contentWindow });
      say({ source: null });
      stopNone();
      expect(heard).toEqual([]);
      expect(none.isOpen()).toBe(false);
      expect(none.send({ action: 'THEME_CHANGED' })).toBe(false);
    });

    it('for everybody who listens', () => {
      const second = vi.fn();
      const stopSecond = line.listen(second);
      say({ source: own.iframe.contentWindow });
      stopSecond();
      say({ source: own.iframe.contentWindow });
      expect(second).toHaveBeenCalledTimes(1);
      expect(heard).toHaveLength(2);
    });

    it('while GO is locked, only where the app has gone', () => {
      // As in a tab: a window of GO's around the app's frame.
      const around = frameAt('').iframe.contentWindow as Window;
      const locked = createFrameLine({
        app: APP,
        frame: () => own.iframe,
        frameWindow: around,
      });
      stop();
      stop = locked.listen((message) => heard.push(message));
      const gate = createQappRequestLockGate({
        isLocked: () => true,
        lockedMessage: () => 'locked',
      });
      gate.engage();
      const port = { postMessage: vi.fn() };
      const from = { to: around, source: own.iframe.contentWindow };
      say({ ...from, ports: [port] });
      expect(heard).toEqual([]);
      expect(port.postMessage).toHaveBeenCalledTimes(1);
      say({
        ...from,
        data: { action: 'NAVIGATION_HISTORY', requestedHandler: 'UI' },
      });
      gate.release();
      expect(heard).toHaveLength(1);
      say(from);
      expect(heard).toHaveLength(2);
    });

    it('nothing after it was told to stop', () => {
      stop();
      stop();
      say({ source: own.iframe.contentWindow });
      expect(heard).toEqual([]);
    });
  });

  describe('answers', () => {
    it('on the way the message left open, and on no other', () => {
      const port = { postMessage: vi.fn() };
      const toApp = vi.spyOn(own.iframe.contentWindow as Window, 'postMessage');
      say({ ports: [port], source: own.iframe.contentWindow });
      heard[0].answer?.({ result: 'GO', error: null });
      expect(port.postMessage).toHaveBeenCalledTimes(1);
      expect(port.postMessage).toHaveBeenCalledWith({
        result: 'GO',
        error: null,
      });
      expect(toApp).not.toHaveBeenCalled();
    });

    it('with an error of its own when the answer cannot be carried', () => {
      const port = {
        postMessage: vi.fn(() => {
          throw new DOMException('could not be cloned', 'DataCloneError');
        }),
      };
      say({ ports: [port], source: own.iframe.contentWindow });
      expect(() =>
        heard[0].answer?.({ result: () => {}, error: null })
      ).toThrow('could not be cloned');
    });

    it('nothing when the message left none', () => {
      say({ source: own.iframe.contentWindow });
      expect(heard[0].answer).toBeUndefined();
    });
  });

  describe('sends', () => {
    const message = { action: 'THEME_CHANGED', theme: 'dark' };

    it("to the app's own address only", () => {
      const toApp = vi.spyOn(own.iframe.contentWindow as Window, 'postMessage');
      expect(line.isOpen()).toBe(true);
      expect(line.send(message)).toBe(true);
      expect(toApp.mock.calls).toEqual([[message, NODE]]);
    });

    it.each(['', 'about:blank', 'data:text/html,x'])(
      'nothing while its frame has %j for an address',
      (src) => {
        const toApp = vi.spyOn(
          own.iframe.contentWindow as Window,
          'postMessage'
        );
        own.at.src = src;
        expect(line.send(message)).toBe(false);
        expect(toApp).not.toHaveBeenCalled();
      }
    );

    it('and says so when it could not', () => {
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(
        own.iframe.contentWindow as Window,
        'postMessage'
      ).mockImplementation(() => {
        throw new DOMException('could not be cloned', 'DataCloneError');
      });
      expect(line.send(message)).toBe(false);
      quiet.mockRestore();
    });
  });

  it('knows its app from GO, and nobody can change that later', () => {
    const given = { ...APP };
    const { app } = createFrameLine({
      app: given,
      frame: () => own.iframe,
      frameWindow: window,
    });
    given.name = 'Other';
    expect(app).toEqual(APP);
    expect(() => {
      (app as { name?: string }).name = 'Other';
    }).toThrow();
    expect(app.name).toBe('Q-Tube');
  });
});

describe("a viewer's line", () => {
  const lineOf = (app: LineApp) => {
    const { iframe } = frameAt(`${NODE}/render/APP/Q-Tube`);
    return renderHook(
      (props: {
        app: LineApp;
        frameWindow: Window;
        frame?: HTMLIFrameElement;
      }) =>
        // A new ref each time, as some viewers hand it over.
        useFrameLine(
          props.frameWindow,
          { current: props.frame ?? iframe },
          { ...props.app }
        ),
      { initialProps: { app, frameWindow: window } }
    );
  };

  afterEach(() => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
  });

  it('stays the same while its app does', () => {
    const { result, rerender } = lineOf(APP);
    const before = result.current;
    rerender({ app: { ...APP, isDevMode: false }, frameWindow: window });
    expect(result.current).toBe(before);
    expect(before.isOpen()).toBe(true);
  });

  it('follows its viewer to another frame', () => {
    const { result, rerender } = lineOf(APP);
    const { iframe } = frameAt(`${NODE}/render/APP/Q-Tube`);
    const toOld = vi.spyOn(window.frames[0], 'postMessage');
    const toNew = vi.spyOn(iframe.contentWindow as Window, 'postMessage');
    rerender({ app: APP, frameWindow: window, frame: iframe });
    result.current.send({ action: 'THEME_CHANGED' });
    expect(toNew).toHaveBeenCalledTimes(1);
    expect(toOld).not.toHaveBeenCalled();
  });

  it.each([
    { tabId: 'tab-2' },
    { name: 'Other' },
    { service: 'WEBSITE' },
    { identifier: 'one' },
    { isDevMode: true },
    { isPrivate: true },
    { isPreview: true },
  ])('is a new one for %j', (change) => {
    const { result, rerender } = lineOf(APP);
    const before = result.current;
    rerender({ app: { ...APP, ...change }, frameWindow: window });
    expect(result.current).not.toBe(before);
    expect(result.current.app).toMatchObject({ ...APP, ...change });
  });

  it('is a new one when its frame stands in a new window', () => {
    const { result, rerender } = lineOf(APP);
    const before = result.current;
    const { iframe } = frameAt('');
    rerender({ app: APP, frameWindow: iframe.contentWindow as Window });
    expect(result.current).not.toBe(before);
  });
});
