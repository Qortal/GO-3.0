import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuotedMessageFrame } from './QuotedMessageFrame';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const show = (touchSized: boolean) => {
  const onOpenConversation = vi.fn();
  cleanup();
  render(
    <QuotedMessageFrame
      onOpenConversation={onOpenConversation}
      touchSized={touchSized}
    >
      quoted
    </QuotedMessageFrame>
  );
  return { button: screen.getByRole('button'), onOpenConversation };
};

describe('the button beside a quoted message', () => {
  it('says what it does under the mouse, but not under a finger', async () => {
    fireEvent.mouseOver(show(false).button);
    expect(await screen.findByRole('tooltip')).toBeTruthy();

    const { button } = show(true);
    vi.useFakeTimers();
    fireEvent.touchStart(button);
    fireEvent.mouseOver(button);
    act(() => void vi.advanceTimersByTime(2000));
    vi.useRealTimers();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('opens the conversation, and not the message under it', () => {
    const { button, onOpenConversation } = show(true);
    const onRow = vi.fn();
    document.body.addEventListener('click', onRow);
    fireEvent.click(button);
    expect(onOpenConversation).toHaveBeenCalledOnce();
    expect(onRow).not.toHaveBeenCalled();
    document.body.removeEventListener('click', onRow);
  });
});
