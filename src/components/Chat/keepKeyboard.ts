import { getSoftKeyboardGatedInset } from '../../hooks/useSoftKeyboardInset';
import { isGoLayout } from '../../layout/goLayout';

/** What is lower than this at the edge of the screen is no keyboard. */
const KEYBOARD_PX = 160;
/** Android decides about the keyboard within a tap, at its end. */
const TAP_MS = 300;

let endOfTap: (() => void) | null = null;

/** Until the tap is over, this field asks for no keyboard. */
const askForNone = (field: HTMLElement) => {
  endOfTap?.();
  const before = field.getAttribute('inputmode');
  field.setAttribute('inputmode', 'none');
  const timer = window.setTimeout(() => endOfTap?.(), TAP_MS);
  endOfTap = () => {
    endOfTap = null;
    window.clearTimeout(timer);
    if (before === null) field.removeAttribute('inputmode');
    else field.setAttribute('inputmode', before);
  };
};

/**
 * For the press on a small button beside the message: the keyboard stays as
 * it is, open or closed, and the cursor stays in the message.
 *
 * Left alone, the press takes the cursor from the message, and the keyboard
 * closes. But after files were picked the message has the cursor while the
 * keyboard is closed, and Android opens it on any tap then, moving everything
 * away from the finger.
 */
export const keepKeyboardAsItIs = (event: {
  preventDefault: () => void;
}): void => {
  event.preventDefault();
  if (!isGoLayout() || getSoftKeyboardGatedInset() > KEYBOARD_PX) return;
  const withCursor = document.activeElement;
  if (withCursor instanceof HTMLElement && withCursor !== document.body) {
    askForNone(withCursor);
  }
};
