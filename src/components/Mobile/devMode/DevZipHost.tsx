import { useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { ShareReceiver } from '../../../plugins/ShareReceiver';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { readSharedFile } from '../../../utils/readSharedFile';
import { goDevModeEnabledAtom } from './devModeApp';
import {
  DEV_ZIP_REQUEST_EVENT,
  dropDevZip,
  initDevZipIntake,
  takeDevZipRequest,
} from './devZipIntake';
import { useDevZipOpener } from './useDevZipOpener';

/**
 * GO in Android's "Open with" list for a .zip: there while Dev Mode is on,
 * and a zip opened that way starts in a tab like one picked with the Dev
 * Mode button.
 */
export function DevZipHost() {
  const enabled = useAtomValue(goDevModeEnabledAtom);
  const { openZip, sayDevModeOff, sayProblem } = useDevZipOpener();

  useEffect(() => {
    void ShareReceiver.setDevZipTarget(enabled);
  }, [enabled]);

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
    void readSharedFile(zip.item).then((file) => {
      if (file) return openZip(file, { fromOtherApp: true });
      sayProblem('unreadable');
      return undefined;
    });
  };

  useEffect(() => {
    const take = () => takeRef.current();
    subscribeToEvent(DEV_ZIP_REQUEST_EVENT, take);
    initDevZipIntake();
    take();
    return () => unsubscribeFromEvent(DEV_ZIP_REQUEST_EVENT, take);
  }, []);

  return null;
}
