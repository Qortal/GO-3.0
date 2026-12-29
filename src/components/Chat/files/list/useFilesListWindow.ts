import { useCallback, useEffect, useRef, useState } from 'react';
import { isAndroidApp } from '../../../../utils/androidApp';
import { type useWayBack } from '../../useWayBack';

type Window = 'closed' | 'open' | 'waiting';

/**
 * The window with the files of a chat. On Android it makes way for a message
 * of its own and waits, so that Back brings it back as it was: the same kind,
 * the same search, the same place in the list.
 *
 * @param chat the chat that is shown, empty for one without such a list.
 */
export function useFilesListWindow(
  chat: string,
  remember: ReturnType<typeof useWayBack>
) {
  const [state, setState] = useState<{ chat: string; window: Window }>({
    chat,
    window: 'closed',
  });
  // It doesn't open by itself when a chat is opened again. (React runs this
  // again also when the section comes back on screen with the same chat.)
  useEffect(
    () =>
      setState((current) =>
        current.chat === chat ? current : { chat, window: 'closed' }
      ),
    [chat]
  );
  const window = chat && state.chat === chat ? state.window : 'closed';
  const windowRef = useRef(window);
  windowRef.current = window;

  const open = useCallback(() => setState({ chat, window: 'open' }), [chat]);
  const close = useCallback(() => setState({ chat, window: 'closed' }), [chat]);
  /** For a message of the list: `to` is where the chat then is. */
  const makeWay = useCallback(
    ({ goBack, to }: { goBack?: () => void; to: string }) => {
      if (!isAndroidApp()) {
        close();
        return;
      }
      setState({ chat, window: 'waiting' });
      remember({
        forget: () =>
          setState((current) =>
            current.window === 'waiting'
              ? { ...current, window: 'closed' }
              : current
          ),
        goBack: () => {
          // Opened and closed by hand in the meantime.
          if (windowRef.current !== 'waiting') return false;
          goBack?.();
          open();
        },
        to,
      });
    },
    [chat, close, open, remember]
  );

  return {
    close,
    isOpen: window === 'open',
    isThere: window !== 'closed',
    makeWay,
    open,
  };
}
