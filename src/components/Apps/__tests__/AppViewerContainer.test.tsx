import { act, render } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ native: true }));
const viewerRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('../../../utils/platform', () => ({
  isCapacitor: () => platform.native,
}));
vi.mock('../../Desktop/CustomTitleBar', () => ({ appChromeOffsetPx: '0px' }));
vi.mock('react-frame-component', () => ({
  default: ({ children }: { children: unknown }) => (
    <div data-testid="frame">{children as never}</div>
  ),
}));
vi.mock('../AppViewer', () => ({
  AppViewer: () => {
    viewerRenders.count += 1;
    return <div data-testid="viewer" />;
  },
}));

import AppViewerContainer from '../AppViewerContainer';
import {
  appTabIdsOutsideStrip,
  reloadAppOutsideStrip,
  resetAppsOutsideStrip,
} from '../../../hooks/useAppsOutsideStrip';

let hidden = false;
let fullscreenElement: Element | null = null;

const setHidden = (value: boolean) => {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};

const containerDisplay = (root: HTMLElement) =>
  window.getComputedStyle(
    root.querySelector('[data-testid="frame"]')!.parentElement!
  ).display;

describe('AppViewerContainer background pause', () => {
  beforeEach(() => {
    platform.native = true;
    hidden = false;
    fullscreenElement = null;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });
  });

  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).hidden;
    delete (document as unknown as Record<string, unknown>).fullscreenElement;
  });

  const renderSelected = () =>
    render(
      <AppViewerContainer
        app={{ tabId: 't1' }}
        hide={false}
        isDevMode={false}
        isSelected
      />
    );

  it('hides the open Q-App while GO is off screen and restores it', () => {
    const { container } = renderSelected();
    expect(containerDisplay(container)).toBe('flex');
    setHidden(true);
    expect(containerDisplay(container)).toBe('none');
    // The frame stays mounted: state and media survive the pause.
    expect(container.querySelector('[data-testid="viewer"]')).not.toBeNull();
    setHidden(false);
    expect(containerDisplay(container)).toBe('flex');
  });

  it('leaves a fullscreen Q-App frame alone', () => {
    fullscreenElement = document.createElement('iframe');
    const { container } = renderSelected();
    setHidden(true);
    expect(containerDisplay(container)).toBe('flex');
  });

  it('never pauses on desktop', () => {
    platform.native = false;
    const { container } = renderSelected();
    setHidden(true);
    expect(containerDisplay(container)).toBe('flex');
  });

  // With the container memoized, no parent render re-checks the fullscreen
  // frame: its end has to reach the pause by itself.
  it('pauses a frame whose fullscreen ends while GO is off screen', () => {
    fullscreenElement = document.createElement('iframe');
    const { container } = renderSelected();
    setHidden(true);
    expect(containerDisplay(container)).toBe('flex');
    fullscreenElement = null;
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(containerDisplay(container)).toBe('none');
    setHidden(false);
    expect(containerDisplay(container)).toBe('flex');
  });

  // Gone to the background with a fullscreen frame, then back: the frame
  // shows, and the next full screen there renders nothing again.
  it('follows the full screen only while GO is off screen', () => {
    viewerRenders.count = 0;
    const { container } = renderSelected();
    const fullscreenChange = (element: Element | null) => {
      fullscreenElement = element;
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'));
      });
    };

    // On screen: a video entering and leaving full screen renders nothing.
    const mounted = viewerRenders.count;
    fullscreenChange(document.createElement('iframe'));
    fullscreenChange(null);
    expect(viewerRenders.count).toBe(mounted);

    fullscreenChange(document.createElement('iframe'));
    setHidden(true);
    expect(containerDisplay(container)).toBe('flex');
    fullscreenChange(null);
    expect(containerDisplay(container)).toBe('none');
    setHidden(false);
    expect(containerDisplay(container)).toBe('flex');

    const back = viewerRenders.count;
    fullscreenChange(document.createElement('iframe'));
    fullscreenChange(null);
    expect(viewerRenders.count).toBe(back);
  });
});

// AppsDesktop renders for every tab change; an open Q-App's viewer only for
// its own props.
describe('AppViewerContainer memo', () => {
  beforeEach(() => {
    platform.native = true;
    viewerRenders.count = 0;
  });

  it('does not render the viewer again for a parent render with the same props', () => {
    const app = { tabId: 't1', name: 'Q-Tube', service: 'APP' };
    const ref = createRef<HTMLIFrameElement>();
    let bump: () => void = () => {};
    let select: (value: boolean) => void = () => {};
    const Parent = () => {
      const [, setCount] = useState(0);
      const [selected, setSelected] = useState(true);
      bump = () => setCount((n) => n + 1);
      select = setSelected;
      return (
        <AppViewerContainer
          app={app}
          customHeight="100%"
          fillParent
          hide={false}
          isDevMode={false}
          isSelected={selected}
          ref={ref}
        />
      );
    };
    render(<Parent />);
    const mounted = viewerRenders.count;
    expect(mounted).toBeGreaterThan(0);

    act(() => bump());
    act(() => bump());
    expect(viewerRenders.count).toBe(mounted);

    // A prop of its own still gets through.
    act(() => select(false));
    expect(viewerRenders.count).toBeGreaterThan(mounted);
  });
});

describe('a Q-App viewer shown outside the tabs', () => {
  const Q_MANAGER = {
    name: 'Q-Manager',
    path: '?groupId=1',
    service: 'APP',
    tabId: '5558588',
  };
  const refreshed: unknown[] = [];
  const onRefresh = (event: Event) =>
    refreshed.push((event as CustomEvent).detail);

  afterEach(() => {
    refreshed.length = 0;
    document.removeEventListener('refreshApp', onRefresh);
    resetAppsOutsideStrip();
  });

  it('is listed for the account panel while mounted, which can reload it', () => {
    const { unmount } = render(
      <AppViewerContainer
        app={Q_MANAGER}
        customHeight="100%"
        hide={false}
        isDevMode={false}
        isSelected
        outsideStrip
      />
    );
    expect(appTabIdsOutsideStrip()).toEqual(['5558588']);

    document.addEventListener('refreshApp', onRefresh);
    expect(reloadAppOutsideStrip('5558588')).toBe(true);
    expect(refreshed).toEqual([{ tabId: '5558588' }]);

    unmount();
    expect(appTabIdsOutsideStrip()).toEqual([]);
    expect(reloadAppOutsideStrip('5558588')).toBe(false);
  });

  it('is not listed when it is a tab', () => {
    render(
      <AppViewerContainer
        app={{ ...Q_MANAGER, tabId: 'tab-1' }}
        hide={false}
        isDevMode={false}
        isSelected
      />
    );
    expect(appTabIdsOutsideStrip()).toEqual([]);
  });
});
