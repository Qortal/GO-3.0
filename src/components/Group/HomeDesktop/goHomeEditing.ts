import { atom } from 'jotai';

/**
 * Home is being edited (GO): its windows can be moved, resized and hidden,
 * and their content takes no touches. The swipe between sections steps
 * aside meanwhile, as it does while the widgets screen is arranged
 * (goWidgetsEditingAtom).
 */
export const goHomeEditingAtom = atom(false);
