import { useAtomValue } from 'jotai';
import type { MobileSectionKey } from '../Mobile/mobileTabOrder';
import { goWidgetsEditingAtom } from '../Mobile/widgets/goWidgets';
import { goHomeEditingAtom } from './HomeDesktop/goHomeEditing';

/**
 * Whether a sideways swipe on a phone may switch sections now (Group's
 * useSectionSwipe). Not in Dev Mode, not over a Q-App (its frame owns its
 * swipes), not on full-screen group panels, and not while the widgets
 * screen is arranged or Home is edited: drags are the windows' then.
 */
export const useMobileSectionSwipeEnabled = ({
  isMobile,
  section,
  devMode,
  qappFrameOnScreen,
  groupPanelOpen,
}: {
  isMobile: boolean;
  /** The section showing, null when none of the swipeable ones is. */
  section: MobileSectionKey | null;
  devMode: boolean;
  qappFrameOnScreen: boolean;
  groupPanelOpen: boolean;
}): boolean => {
  const widgetsEditing = useAtomValue(goWidgetsEditingAtom);
  const homeEditing = useAtomValue(goHomeEditingAtom);
  return (
    isMobile &&
    section !== null &&
    !devMode &&
    !(section === 'apps' && qappFrameOnScreen) &&
    !groupPanelOpen &&
    !(section === 'widgets' && widgetsEditing) &&
    !(section === 'home' && homeEditing)
  );
};
