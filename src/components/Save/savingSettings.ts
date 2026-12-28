import { atom } from 'jotai';

/**
 * A save of the account's settings to QDN is under way, from the question
 * with the fee to the answer. Whatever offers one, or puts QDN's copy back,
 * waits for it: a second save would pay for the same settings again.
 */
export const savingSettingsAtom = atom(false);
