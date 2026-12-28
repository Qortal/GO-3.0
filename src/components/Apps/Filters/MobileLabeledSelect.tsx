import {
  Box,
  MenuItem,
  Select,
  Typography,
  useTheme,
  type SelectChangeEvent,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import type { ReactNode } from 'react';

export type MobileSelectOption = {
  value: string;
  label: string;
  /** An icon or a category's emoji. */
  icon?: ReactNode;
  /** How many apps it shows. */
  count?: number;
};

type MobileLabeledSelectProps = {
  id: string;
  label: string;
  value: string;
  options: MobileSelectOption[];
  onChange: (event: SelectChangeEvent) => void;
  /** It narrows the list now: the field is marked in the accent colour. */
  isActive?: boolean;
};

const oneLine = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/**
 * A dropdown of the phone's filter row: a soft rounded field with its name
 * over the chosen value, and a list with an icon, a count and a tick.
 */
export const MobileLabeledSelect = ({
  id,
  label,
  value,
  options,
  onChange,
  isActive = false,
}: MobileLabeledSelectProps) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const accent = theme.palette.primary.main;
  const ink = theme.palette.text.primary;
  const chosen = options.find((option) => option.value === value);

  return (
    <Select
      fullWidth
      IconComponent={KeyboardArrowDownRoundedIcon}
      id={id}
      MenuProps={{
        anchorOrigin: { horizontal: 'left', vertical: 'bottom' },
        // Select passes these on, but not slotProps.list.
        MenuListProps: { 'aria-label': label, sx: { p: 0.75 } },
        slotProps: {
          paper: {
            sx: {
              backgroundImage: 'none',
              border: `1px solid ${alpha(ink, isDark ? 0.1 : 0.08)}`,
              borderRadius: '18px',
              boxShadow: isDark
                ? `0 18px 44px ${alpha('#000', 0.55)}`
                : `0 18px 44px ${alpha('#1E3248', 0.2)}`,
              maxHeight: 'min(420px, 60vh)',
              minWidth: 220,
              mt: 0.75,
            },
          },
        },
        transformOrigin: { horizontal: 'left', vertical: 'top' },
      }}
      onChange={onChange}
      renderValue={() => (
        <>
          <Typography
            component="span"
            sx={{
              color: isActive ? 'primary.main' : 'text.secondary',
              display: 'block',
              fontSize: 10.5,
              fontWeight: 600,
              letterSpacing: 0.2,
              lineHeight: 1.25,
              ...oneLine,
            }}
          >
            {label}
          </Typography>
          <Typography
            component="span"
            sx={{
              color: 'text.primary',
              display: 'block',
              fontSize: 12.5,
              fontWeight: 600,
              lineHeight: 1.35,
              ...oneLine,
            }}
          >
            {chosen?.label ?? value}
          </Typography>
        </>
      )}
      SelectDisplayProps={{
        'aria-label': `${label}: ${chosen?.label ?? value}`,
      }}
      sx={{
        backgroundColor: isActive
          ? alpha(accent, isDark ? 0.16 : 0.12)
          : alpha(ink, isDark ? 0.05 : 0.04),
        borderRadius: '14px',
        transition: 'background-color 200ms ease',
        '& .MuiOutlinedInput-notchedOutline': {
          borderColor: isActive
            ? alpha(accent, 0.55)
            : alpha(ink, isDark ? 0.07 : 0.08),
        },
        '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
          borderColor: accent,
          borderWidth: 1,
        },
        '& .MuiSelect-icon': {
          color: isActive ? 'primary.main' : 'text.secondary',
          fontSize: 18,
          right: 5,
          top: 'calc(50% - 9px)',
        },
        '& .MuiSelect-select.MuiSelect-outlined': {
          minHeight: 0,
          pl: 1.2,
          pr: '24px',
          py: 0.85,
        },
      }}
      value={value}
    >
      {options.map((option) => {
        const isChosen = option.value === value;
        return (
          <MenuItem
            key={option.value}
            sx={{
              borderRadius: '12px',
              gap: 1.25,
              minHeight: 44,
              px: 1.25,
              '&.Mui-selected, &.Mui-selected.Mui-focusVisible, &.Mui-selected:hover':
                {
                  backgroundColor: alpha(accent, isDark ? 0.18 : 0.12),
                },
            }}
            value={option.value}
          >
            {option.icon ? (
              <Box
                aria-hidden
                component="span"
                sx={{
                  color: isChosen ? 'primary.main' : 'text.secondary',
                  display: 'inline-flex',
                  flexShrink: 0,
                  fontSize: 18,
                  justifyContent: 'center',
                  lineHeight: 1,
                  width: 22,
                  '& svg': { fontSize: 20 },
                }}
              >
                {option.icon}
              </Box>
            ) : null}
            <Typography
              component="span"
              sx={{
                color: isChosen ? 'primary.main' : 'text.primary',
                flex: 1,
                fontSize: 14,
                fontWeight: isChosen ? 700 : 500,
                minWidth: 0,
                ...oneLine,
              }}
            >
              {option.label}
            </Typography>
            {option.count === undefined ? null : (
              <Typography
                component="span"
                sx={{
                  color: 'text.secondary',
                  flexShrink: 0,
                  fontSize: 12,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {option.count}
              </Typography>
            )}
            {isChosen ? (
              <CheckRoundedIcon
                sx={{ color: 'primary.main', flexShrink: 0, fontSize: 18 }}
              />
            ) : null}
          </MenuItem>
        );
      })}
    </Select>
  );
};
