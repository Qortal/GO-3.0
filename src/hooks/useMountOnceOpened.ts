import { useRef } from 'react';

/**
 * False until the first render where `open` is true, then true for the rest
 * of the component's life. For dialogs and popovers whose closed render is
 * costly (the component's own body still runs while its MUI Modal shows
 * nothing): render them only once `open` has been true. They then mount
 * already open (MUI Dialog and Popover pass `appear`, so the enter transition
 * still plays) and stay mounted, so closing, the exit transition and their
 * own state behave as before.
 *
 * A render-time latch like ChatGroup's hasMountedReticulumChatListRef. Refs
 * survive an <Activity> hiding and showing the component again, so a parked
 * chat keeps what it has already opened.
 */
export function useMountOnceOpened(open: boolean): boolean {
  const openedRef = useRef(false);
  if (open) openedRef.current = true;
  return openedRef.current;
}
