import { useCallback, useEffect, useRef } from 'react';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';

/** Before the chat itself is left, after everything drawn over it. */
const WAY_BACK_PRIORITY = BACK_PRIORITY.detail + 1;

type Step = {
  /** Returns false when there is nothing to return to any more. */
  goBack: () => boolean | void;
  /** The place the jump led to. */
  to: string;
  /** Called instead of `goBack` when nobody will return that way any more. */
  forget?: () => void;
};

/**
 * A link in a chat leads to another place of the same chat. Android's Back
 * then returns to where the reader was, jump by jump, before it leaves the
 * chat. Who went on from there by hand has left that way.
 *
 * @param place what the chat shows now, such as its group and channel.
 * @returns to be called with each jump: where it leads and how to return.
 */
export function useWayBack(place: string, enabled: boolean) {
  const stepsRef = useRef<Step[]>([]);
  const placeRef = useRef(place);
  placeRef.current = place;

  const forgetAll = useCallback(() => {
    const steps = stepsRef.current;
    stepsRef.current = [];
    steps.forEach(({ forget }) => forget?.());
  }, []);

  useEffect(() => {
    const steps = stepsRef.current;
    if (steps.length > 0 && steps[steps.length - 1].to !== place) forgetAll();
  }, [forgetAll, place]);

  useAndroidBack(
    () => {
      const steps = stepsRef.current;
      while (steps.length > 0) {
        const step = steps.pop();
        // One that led nowhere: the chat is still where it was before.
        if (step.to !== placeRef.current) step.forget?.();
        else if (step.goBack() !== false) return true;
      }
      return false;
    },
    { enabled, priority: WAY_BACK_PRIORITY }
  );

  return useCallback((step: Step) => {
    stepsRef.current.push(step);
  }, []);
}
