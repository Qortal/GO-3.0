import { atomWithReset } from 'jotai/utils';
import type { PublishEditTarget } from '../../atoms/appsAtoms';
import type { PublishFormStatus } from './AppPublish';

/** The Apps window's screens that show the publish form. */
export type PublishMode = 'publish' | 'publish-app' | 'publish-website';

export const isPublishMode = (mode: string): mode is PublishMode =>
  mode === 'publish' || mode === 'publish-app' || mode === 'publish-website';

/** What a publish form was opened for, and the screen that opens it again. */
export interface PublishFormTarget {
  key: string;
  mode: PublishMode;
  /** The app or website being updated; null for a new one. */
  edit: PublishEditTarget | null;
}

/**
 * The form a screen asks for. Only Update has a target: one left over from
 * an earlier update never locks a new publish to that app.
 */
export const publishFormTarget = (
  mode: PublishMode,
  editTarget: PublishEditTarget | null
): PublishFormTarget => {
  const edit = mode === 'publish' ? editTarget : null;
  return {
    key: [mode, edit?.service ?? '', edit?.name ?? ''].join('\n'),
    mode,
    edit,
  };
};

export type UnfinishedPublish = PublishFormStatus &
  Pick<PublishFormTarget, 'mode' | 'edit'>;

/**
 * The form kept behind another screen because it holds input that isn't
 * published, or is publishing: My apps leads back to it.
 */
export const unfinishedPublishAtom = atomWithReset<UnfinishedPublish | null>(
  null
);
