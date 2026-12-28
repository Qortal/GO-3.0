import { act, render, screen, waitFor } from '@testing-library/react';
import { Autocomplete, Dialog, Menu, MenuItem, TextField } from '@mui/material';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
  registerAndroidBackHandler,
  useAndroidBack,
} from './androidBack';

const press = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const gone = (text: string) =>
  waitFor(() => expect(screen.queryByText(text)).toBeNull());

/** What is behind the windows: the chat, then Home. */
const behind = vi.fn(() => true);
let removeBehind = () => {};

beforeEach(() => {
  behind.mockClear();
  removeBehind = registerAndroidBackHandler(behind, BACK_PRIORITY.detail);
});
afterEach(() => removeBehind());

function PlainWindow({ stays = false }: { stays?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      disableEscapeKeyDown={stays}
      onClose={() => setOpen(false)}
    >
      plain window
    </Dialog>
  );
}

function WindowWithHandler({ takes = true }: { takes?: boolean }) {
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  useAndroidBack(
    () => {
      if (takes) setOpen(false);
      return takes;
    },
    { priority: BACK_PRIORITY.dialog, enabled: open }
  );
  return (
    <Dialog open={open} onClose={() => setOpen(false)}>
      <button onClick={(event) => setMenu(event.currentTarget)}>more</button>
      <Menu open={Boolean(menu)} anchorEl={menu} onClose={() => setMenu(null)}>
        <MenuItem>menu entry</MenuItem>
      </Menu>
    </Dialog>
  );
}

/** Back goes one step back inside the window before it closes it. */
function WindowWithSteps() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(2);
  useAndroidBack(
    () => {
      if (step > 1) setStep(step - 1);
      else setOpen(false);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: open }
  );
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <Dialog open={open} onClose={() => setOpen(false)}>
        step {step}
      </Dialog>
    </>
  );
}

/** A window that opens another one, both without a handler. */
function WindowOverWindow() {
  const [outer, setOuter] = useState(true);
  const [inner, setInner] = useState(false);
  return (
    <>
      <Dialog open={outer} onClose={() => setOuter(false)}>
        <button onClick={() => setInner(true)}>open inner</button>
      </Dialog>
      <Dialog open={inner} onClose={() => setInner(false)}>
        inner window
      </Dialog>
    </>
  );
}

function WindowWithSuggestions() {
  const [open, setOpen] = useState(true);
  return (
    <Dialog open={open} onClose={() => setOpen(false)}>
      <p>search window</p>
      <Autocomplete
        freeSolo
        openOnFocus
        options={['alice', 'bob']}
        renderInput={(params) => <TextField {...params} label="name" />}
      />
    </Dialog>
  );
}

/** A card below the windows that opens by itself. */
function CardUnderWindow() {
  const [open, setOpen] = useState(true);
  const [card, setCard] = useState(false);
  useAndroidBack(
    () => {
      setCard(false);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: card, underWindows: true }
  );
  return (
    <>
      <button onClick={() => setCard(true)}>node went away</button>
      {card && <p>card</p>}
      <Dialog open={open} onClose={() => setOpen(false)}>
        plain window
      </Dialog>
    </>
  );
}

describe('Android Back with a window or menu open', () => {
  it('leaves a window with a handler of its own to that handler', async () => {
    render(<WindowWithSteps />);
    await act(async () => screen.getByText('open').click());
    expect(screen.getByText('step 2')).toBeTruthy();

    expect(press()).toBe(true);
    expect(screen.getByText('step 1')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('step 1');
    expect(behind).not.toHaveBeenCalled();
  });

  it('closes a window that has no handler of its own', async () => {
    render(<PlainWindow />);
    expect(press()).toBe(true);
    await gone('plain window');
    expect(behind).not.toHaveBeenCalled();

    expect(press()).toBe(true);
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it('closes a menu first, then the window under it', async () => {
    render(<WindowWithHandler />);
    await act(async () => {});
    act(() => screen.getByText('more').click());
    expect(screen.getByText('menu entry')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('menu entry');
    expect(screen.getByText('more')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('more');
    expect(behind).not.toHaveBeenCalled();
  });

  it('closes a window whose handler let the press through', async () => {
    render(<WindowWithHandler takes={false} />);
    expect(press()).toBe(true);
    await gone('more');
    expect(behind).not.toHaveBeenCalled();
  });

  it('leaves a window open that Escape does not close', () => {
    render(<PlainWindow stays />);
    press();
    expect(screen.getByText('plain window')).toBeTruthy();
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it('leaves a second press during the closing to what is behind', () => {
    render(<PlainWindow />);
    press();
    press();
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it('keeps a quick second press from what is behind an open window', async () => {
    render(<WindowOverWindow />);
    await act(async () => screen.getByText('open inner').click());
    expect(screen.getByText('inner window')).toBeTruthy();

    expect(press()).toBe(true);
    // The inner one is still fading out.
    expect(press()).toBe(true);
    await gone('inner window');
    expect(screen.getByText('open inner')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('open inner');
    expect(behind).not.toHaveBeenCalled();
  });

  it('closes a list of suggestions before the window it is in', async () => {
    render(<WindowWithSuggestions />);
    const field = screen.getByRole('combobox');
    act(() => field.focus());
    expect(screen.getByText('alice')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('alice');
    expect(screen.getByText('search window')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('search window');
    expect(behind).not.toHaveBeenCalled();
  });

  it('closes the window before a card that opened below it', async () => {
    render(<CardUnderWindow />);
    await act(async () => screen.getByText('node went away').click());

    expect(press()).toBe(true);
    await gone('plain window');
    expect(screen.getByText('card')).toBeTruthy();

    expect(press()).toBe(true);
    await gone('card');
    expect(behind).not.toHaveBeenCalled();
  });

  it('lets a call or a full-screen viewer over the window go first', () => {
    render(<PlainWindow />);
    const call = vi.fn(() => true);
    const removeCall = registerAndroidBackHandler(call, BACK_PRIORITY.call);
    expect(press()).toBe(true);
    removeCall();
    expect(call).toHaveBeenCalledTimes(1);
    expect(screen.getByText('plain window')).toBeTruthy();
  });
});
