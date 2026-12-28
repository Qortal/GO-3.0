import { useEffect, useReducer } from 'react';
import { darken, useTheme, type Theme } from '@mui/material';
import CloudOffRoundedIcon from '@mui/icons-material/CloudOffRounded';
import DevicesRoundedIcon from '@mui/icons-material/DevicesRounded';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import { useTranslation } from 'react-i18next';
import { isCapacitor } from '../../utils/platform';
import { MessageGlyph } from './MessageGlyph';
import {
  getReticulumDmDeliveryState,
  reticulumDmDeliveryBoundaryAt,
  waitForReticulumDmDeliveryBoundary,
  type ReticulumDmDeliveryState,
} from './reticulumDmDeliveryState';

const GLYPHS: Record<ReticulumDmDeliveryState, typeof ScheduleRoundedIcon> = {
  sending: ScheduleRoundedIcon,
  only_on_this_phone: CloudOffRoundedIcon,
  on_other_device: DevicesRoundedIcon,
  delivered: DoneAllRoundedIcon,
};

type Props = {
  message: any;
  myAddress: string;
};

/**
 * The 'delivered' tick colour. On the light chat background primary.main is
 * about 1.6:1; darkened it is about 3.4:1 (3:1 is the floor for icons).
 */
export const deliveredGlyphColor = (theme: Theme): string =>
  theme.palette.mode === 'light'
    ? darken(theme.palette.primary.main, 0.35)
    : theme.palette.primary.main;

/**
 * Small static status glyph for the user's own Reticulum DM. No spinner: a
 * message can stay pending for hours, so every state is a still icon. The
 * only clock is the shared one-shot boundary timer ('sending' ->
 * 'only on this phone' after ~30 s).
 */
export const ReticulumDmDeliveryGlyph = ({ message, myAddress }: Props) => {
  const { t } = useTranslation(['reticulum']);
  const theme = useTheme();
  const [, wake] = useReducer((tick: number) => tick + 1, 0);
  const state = getReticulumDmDeliveryState(message, myAddress, Date.now());
  const boundaryAt = reticulumDmDeliveryBoundaryAt(message, state);

  useEffect(() => {
    if (boundaryAt == null) return;
    if (boundaryAt <= Date.now()) {
      // Rendered just before the boundary; show the new state now.
      wake();
      return;
    }
    return waitForReticulumDmDeliveryBoundary(boundaryAt, wake);
  }, [boundaryAt]);

  if (!state) return null;
  // The desktop Hub renders the same list; it is not a phone there.
  const labelState =
    state === 'only_on_this_phone' && !isCapacitor()
      ? 'only_on_this_device'
      : state;
  const label = t(`reticulum:dm.delivery.${labelState}.label`, {
    postProcess: 'capitalizeFirstChar',
  });
  const hint = t(`reticulum:dm.delivery.${labelState}.hint`, {
    postProcess: 'capitalizeFirstChar',
  });
  const color =
    state === 'delivered'
      ? deliveredGlyphColor(theme)
      : state === 'only_on_this_phone'
        ? theme.palette.warning.main
        : theme.palette.text.secondary;

  return (
    <ReticulumDeliveryGlyphView
      color={color}
      hint={hint}
      Icon={GLYPHS[state]}
      label={label}
      state={state}
    />
  );
};

type ViewProps = {
  color: string;
  hint: string;
  Icon: typeof ScheduleRoundedIcon;
  /** 'post' for group posts and Saved Messages (ReticulumPostDeliveryGlyph). */
  kind?: 'dm' | 'post';
  label: string;
  state: string;
};

/** The still icon shared by the DM and the post delivery glyphs. */
export const ReticulumDeliveryGlyphView = ({
  kind = 'dm',
  state,
  ...glyph
}: ViewProps) => (
  <MessageGlyph
    {...glyph}
    data-delivery-kind={kind}
    data-delivery-state={state}
  />
);
