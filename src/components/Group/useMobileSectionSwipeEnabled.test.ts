import { act, renderHook } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { goWidgetsEditingAtom } from '../Mobile/widgets/goWidgets';
import { goHomeEditingAtom } from './HomeDesktop/goHomeEditing';
import { useMobileSectionSwipeEnabled } from './useMobileSectionSwipeEnabled';
import type { MobileSectionKey } from '../Mobile/mobileTabOrder';

const setup = (section: MobileSectionKey | null, overrides = {}) => {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(Provider, { store }, children);
  const hook = renderHook(
    (props: { section: MobileSectionKey | null }) =>
      useMobileSectionSwipeEnabled({
        isMobile: true,
        section: props.section,
        devMode: false,
        qappFrameOnScreen: false,
        groupPanelOpen: false,
        ...overrides,
      }),
    { wrapper, initialProps: { section } }
  );
  return { store, hook };
};

describe('useMobileSectionSwipeEnabled', () => {
  it('swipes between sections on a phone', () => {
    for (const section of ['home', 'apps', 'chat', 'widgets'] as const) {
      expect(setup(section).hook.result.current).toBe(true);
    }
    expect(setup(null).hook.result.current).toBe(false);
    expect(setup('home', { isMobile: false }).hook.result.current).toBe(false);
    expect(setup('home', { devMode: true }).hook.result.current).toBe(false);
    expect(setup('home', { groupPanelOpen: true }).hook.result.current).toBe(
      false
    );
    // A Q-App on screen owns its swipes; only on Apps.
    expect(setup('apps', { qappFrameOnScreen: true }).hook.result.current).toBe(
      false
    );
    expect(setup('home', { qappFrameOnScreen: true }).hook.result.current).toBe(
      true
    );
  });

  it('ignores swipes while Home is edited, on Home only', () => {
    const { store, hook } = setup('home');
    act(() => {
      store.set(goHomeEditingAtom, true);
    });
    expect(hook.result.current).toBe(false);
    hook.rerender({ section: 'chat' });
    expect(hook.result.current).toBe(true);
    hook.rerender({ section: 'home' });
    act(() => {
      store.set(goHomeEditingAtom, false);
    });
    expect(hook.result.current).toBe(true);
  });

  it('ignores swipes while the widgets screen is arranged, there only', () => {
    const { store, hook } = setup('widgets');
    act(() => {
      store.set(goWidgetsEditingAtom, true);
    });
    expect(hook.result.current).toBe(false);
    hook.rerender({ section: 'home' });
    expect(hook.result.current).toBe(true);
  });
});
