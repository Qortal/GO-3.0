import { useEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { appLockedAtom } from '../../../atoms/presence';
import {
  ShareReceiver,
  type SharedMediaItem,
} from '../../../plugins/ShareReceiver';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { readSharedFile } from '../../../utils/readSharedFile';
import { goDevModeEnabledAtom } from './devModeApp';
import {
  DEV_ZIP_REQUEST_EVENT,
  dropDevZip,
  initDevZipIntake,
  takeDevZipRequest,
} from './devZipIntake';
import { DevZipQuestion } from './DevZipQuestion';
import { useDevZipOpener } from './useDevZipOpener';

/**
 * GO in Android's "Open with" list for a .zip: there while Dev Mode is on,
 * and a zip opened that way starts in a tab like one picked with the Dev
 * Mode button, once the person says so: any app can hand GO a zip.
 */
export function DevZipHost() {
  const enabled = useAtomValue(goDevModeEnabledAtom);
  const { openZip, sayDevModeOff, sayProblem } = useDevZipOpener();

  useEffect(() => {
    void ShareReceiver.setDevZipTarget(enabled);
  }, [enabled]);

  const locked = useAtomValue(appLockedAtom);
  const [asked, setAsked] = useState<SharedMediaItem | null>(null);
  const askedRef = useRef(asked);
  askedRef.current = asked;
  // Its copy goes with the question.
  const cancel = () => {
    if (asked) dropDevZip({ item: asked, tooLarge: false });
    setAsked(null);
  };
  const openAsked = () => {
    setAsked(null);
    if (!asked) return;
    void readSharedFile(asked).then((file) => {
      if (file) return openZip(file, { fromOtherApp: true });
      sayProblem('unreadable');
      return undefined;
    });
  };

  const takeRef = useRef<() => void>(() => undefined);
  takeRef.current = () => {
    const zip = takeDevZipRequest();
    if (!zip) return;
    if (!enabled) {
      dropDevZip(zip);
      sayDevModeOff();
      return;
    }
    if (!zip.item) {
      sayProblem(zip.tooLarge ? 'too_large' : 'unreadable');
      return;
    }
    // Only the newest is asked about.
    cancel();
    setAsked(zip.item);
  };

  useEffect(() => {
    const take = () => takeRef.current();
    subscribeToEvent(DEV_ZIP_REQUEST_EVENT, take);
    initDevZipIntake();
    return () => {
      unsubscribeFromEvent(DEV_ZIP_REQUEST_EVENT, take);
      if (askedRef.current) {
        dropDevZip({ item: askedRef.current, tooLarge: false });
      }
    };
  }, []);
  // One left from before the sign-in, or from a lock that took too long.
  useEffect(() => {
    if (!locked) takeRef.current();
  }, [locked]);

  return (
    <DevZipQuestion
      name={asked ? asked.name || 'app.zip' : null}
      onCancel={cancel}
      onOpen={openAsked}
    />
  );
}
