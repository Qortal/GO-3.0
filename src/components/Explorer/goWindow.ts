/**
 * GO: the Explorer as a GO window. On a phone it fills the screen inside the
 * safe areas, and so do the windows it opens (an asset, an avatar of the
 * circle, the Account report…); on a touch screen its controls are at least
 * 44 px; and Android Back closes what is open over it before it steps back
 * through its own pages.
 */
import type { Theme } from '@mui/material/styles';
import {
  SAFE_AREA_BOTTOM,
  SAFE_AREA_LEFT,
  SAFE_AREA_RIGHT,
  SAFE_AREA_TOP,
} from '../../utils/mobileSafeArea';

/** The smallest a control is on a touch screen (CSS px). */
export const TOUCH_TARGET_PX = 44;

/** A touch screen: the phone, whatever its size or orientation. */
export const TOUCH_SCREEN = '@media (pointer: coarse)';

type Overrides = Record<string, unknown>;
type StyleOverride = Overrides | ((props: unknown) => Overrides) | undefined;

/** Adds `extra` to a style override the outer theme may already have. */
function withStyle(existing: StyleOverride, extra: Overrides) {
  if (existing == null) return extra;
  return (props: unknown) => ({
    ...(typeof existing === 'function' ? existing(props) : existing),
    ...extra,
  });
}

/** The outer theme's own settings for one component. */
type ComponentSettings = {
  defaultProps?: Overrides;
  styleOverrides?: Record<string, StyleOverride>;
};

function addStyles(
  existing: ComponentSettings | undefined,
  styles: Record<string, Overrides>,
  defaultProps: Overrides = {}
): ComponentSettings {
  const styleOverrides: Record<string, StyleOverride> = {
    ...existing?.styleOverrides,
  };
  for (const [slot, extra] of Object.entries(styles)) {
    styleOverrides[slot] = withStyle(styleOverrides[slot], extra);
  }
  return {
    ...existing,
    defaultProps: { ...existing?.defaultProps, ...defaultProps },
    styleOverrides,
  };
}

const touchSize = {
  [TOUCH_SCREEN]: { minHeight: TOUCH_TARGET_PX, minWidth: TOUCH_TARGET_PX },
};
const touchHeight = { [TOUCH_SCREEN]: { minHeight: TOUCH_TARGET_PX } };

/**
 * The theme inside the Explorer: GO's own, with its dialogs full screen on a
 * phone (inside the safe areas) and its controls 44 px on a touch screen.
 */
export function explorerGoTheme(outer: Theme, phone: boolean): Theme {
  const components = (outer.components ?? {}) as Record<
    string,
    ComponentSettings | undefined
  >;
  return {
    ...outer,
    components: {
      ...outer.components,
      MuiDialog: addStyles(
        components.MuiDialog,
        {
          paperFullScreen: {
            boxSizing: 'border-box',
            paddingBottom: SAFE_AREA_BOTTOM,
            paddingLeft: SAFE_AREA_LEFT,
            paddingRight: SAFE_AREA_RIGHT,
            paddingTop: SAFE_AREA_TOP,
          },
        },
        phone ? { fullScreen: true } : {}
      ),
      MuiIconButton: addStyles(components.MuiIconButton, { root: touchSize }),
      MuiButton: addStyles(components.MuiButton, { root: touchHeight }),
      MuiToggleButton: addStyles(components.MuiToggleButton, {
        root: touchSize,
      }),
      MuiCheckbox: addStyles(components.MuiCheckbox, { root: touchSize }),
      MuiRadio: addStyles(components.MuiRadio, { root: touchSize }),
      MuiTab: addStyles(components.MuiTab, { root: touchHeight }),
      MuiTabs: addStyles(components.MuiTabs, {
        root: touchHeight,
        scrollButtons: { [TOUCH_SCREEN]: { minWidth: TOUCH_TARGET_PX } },
      }),
      MuiInputBase: addStyles(components.MuiInputBase, { root: touchHeight }),
      MuiMenuItem: addStyles(components.MuiMenuItem, { root: touchHeight }),
      MuiAutocomplete: addStyles(components.MuiAutocomplete, {
        option: touchHeight,
      }),
      MuiChip: addStyles(components.MuiChip, {
        clickable: touchHeight,
      }),
    },
  } as Theme;
}

/** Whether `element` is in the Explorer's own window or in one opened over it. */
function inOrOver(own: Element, element: Element) {
  return (
    own.contains(element) ||
    Boolean(
      own.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
    )
  );
}

/**
 * Closes the suggestions of the search field being typed in (in the
 * Explorer or in a window over it), as Escape would. Returns whether there
 * were any showing.
 */
function closeSuggestions(own: Element): boolean {
  const field = document.activeElement;
  if (
    !(field instanceof HTMLElement) ||
    field.getAttribute('role') !== 'combobox' ||
    !inOrOver(own, field) ||
    !document.querySelector('.MuiAutocomplete-popper')
  )
    return false;
  field.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
  );
  return true;
}

/**
 * Closes the suggestions, window, menu or list open over the Explorer's own
 * window (a search field's suggestions first, then the newest MUI modal
 * after it in the page), as Escape would. Returns whether there was one.
 */
export function closeOverlayOver(own: Element | null): boolean {
  if (!own || typeof document === 'undefined') return false;
  if (closeSuggestions(own)) return true;
  const over = Array.from(
    document.querySelectorAll<HTMLElement>('.MuiModal-root')
  ).filter(
    (modal) =>
      modal !== own &&
      !own.contains(modal) &&
      !modal.classList.contains('MuiModal-hidden') &&
      Boolean(
        own.compareDocumentPosition(modal) & Node.DOCUMENT_POSITION_FOLLOWING
      )
  );
  const top = over[over.length - 1];
  if (!top) return false;
  top.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
  );
  return true;
}
