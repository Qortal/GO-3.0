import { Activity } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';

// The wrapper frame's document is the page's own here (jsdom).
vi.mock('react-frame-component', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useFrame: () => ({ window, document }),
}));
vi.mock('../../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: () => undefined,
}));
vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('./widgetAppOnDevice', () => ({
  WIDGET_APP_RETRY_MS: 60_000,
  refreshWidgetAppOnDevice: vi.fn(async () => undefined),
  useWidgetAppSource: () => ({ kind: 'node' }),
}));

import {
  appTabIdsOutsideStrip,
  reloadAppOutsideStrip,
  resetAppsOutsideStrip,
} from '../../../hooks/useAppsOutsideStrip';
import {
  noteNameGivenToTab,
  tabsGivenOtherName,
} from '../../../utils/chosenName';
import { GoWidgetFrame } from './GoWidgetFrame';
import { goWidgetKey, type SavedGoWidget } from './goWidgets';

const clock: SavedGoWidget = {
  name: 'Clock',
  identifier: null,
  x: 0,
  y: 0,
  w: 4,
  h: 5,
  sizedBy: 'default',
};

const frame = (
  mode: 'visible' | 'hidden',
  onReload: (key: string) => void = () => undefined
) => (
  <Activity mode={mode}>
    <GoWidgetFrame
      widget={clock}
      visible
      isOnScreen={() => true}
      sizePx={{ width: 300, height: 200 }}
      onAskSize={() => undefined}
      interactive
      reloadKey={0}
      onLoaded={() => undefined}
      onReload={onReload}
    />
  </Activity>
);

describe('GoWidgetFrame', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetAppsOutsideStrip();
  });

  it('is offered a reload after a name switch, like an open Q-App', () => {
    const onReload = vi.fn();
    const view = render(frame('visible', onReload));
    // The widget asked for the account's name (its requests carry this id).
    const tabId = 'go-widget:Clock:';
    noteNameGivenToTab('QWidgetOwner', tabId, 'Alice');

    expect(appTabIdsOutsideStrip()).toEqual([tabId]);
    expect(
      tabsGivenOtherName('QWidgetOwner', appTabIdsOutsideStrip(), 'Bob')
    ).toEqual([tabId]);
    expect(reloadAppOutsideStrip(tabId)).toBe(true);
    expect(onReload).toHaveBeenCalledWith(goWidgetKey(clock));

    view.unmount();
    expect(appTabIdsOutsideStrip()).toEqual([]);
  });

  it('tells the widget nobody sees it once its screen is hidden, and again when it shows', () => {
    const view = render(frame('visible'));
    const iframe = view.container.querySelector('iframe')!;
    expect(iframe.src).toContain('/render/APP/Clock');
    const posted = vi
      .spyOn(iframe.contentWindow!, 'postMessage')
      .mockImplementation(() => undefined);
    const visibility = () =>
      posted.mock.calls
        .map(([message]) => message as Record<string, unknown>)
        .filter((message) => message.action === 'GO_WIDGET_VISIBILITY')
        .map((message) => (message.payload as { visible: boolean }).visible);

    // Home parked in its <Activity>: the frame's effects stop.
    act(() => {
      view.rerender(frame('hidden'));
    });
    expect(visibility()).toEqual([false]);

    act(() => {
      view.rerender(frame('visible'));
    });
    expect(visibility()).toEqual([false, true]);
  });
});
