import { useMemo, type ReactNode } from 'react';
import {
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  SelectChangeEvent,
  styled,
} from '@mui/material';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import HowToVoteRoundedIcon from '@mui/icons-material/HowToVoteRounded';
import SortByAlphaRoundedIcon from '@mui/icons-material/SortByAlphaRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import UpdateRoundedIcon from '@mui/icons-material/UpdateRounded';
import { useTranslation } from 'react-i18next';
import { MobileLabeledSelect } from './MobileLabeledSelect';

export type SortOption =
  | 'newest'
  | 'oldest'
  | 'alphabetical'
  | 'highest_rated'
  | 'most_rated'
  | 'recently_updated';

interface SortDropdownProps {
  value: SortOption;
  onChange: (value: SortOption) => void;
  isMobile?: boolean;
}

const StyledFormControl = styled(FormControl, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ isMobile }) => ({
  flex: isMobile ? '1 1 0' : undefined,
  minWidth: isMobile ? 0 : '160px',
  width: isMobile ? '100%' : 'auto',
  '& .MuiInputBase-root': {
    height: isMobile ? '34px' : '36px',
    fontSize: isMobile ? '12px' : '14px',
  },
  '& .MuiInputLabel-root': {
    fontSize: isMobile ? '12px' : '14px',
    transform: isMobile
      ? 'translate(10px, 8px) scale(1)'
      : 'translate(14px, 8px) scale(1)',
    '&.Mui-focused, &.MuiFormLabel-filled': {
      transform: isMobile
        ? 'translate(10px, -9px) scale(0.75)'
        : 'translate(14px, -9px) scale(0.75)',
    },
  },
  '& .MuiSelect-select': {
    padding: isMobile ? '6px 28px 6px 10px' : undefined,
  },
}));

const SORT_OPTIONS: SortOption[] = [
  'alphabetical',
  'newest',
  'oldest',
  'highest_rated',
  'most_rated',
  'recently_updated',
];

const SORT_ICONS: Record<SortOption, ReactNode> = {
  alphabetical: <SortByAlphaRoundedIcon />,
  highest_rated: <StarRoundedIcon />,
  most_rated: <HowToVoteRoundedIcon />,
  newest: <AccessTimeRoundedIcon />,
  oldest: <HistoryRoundedIcon />,
  recently_updated: <UpdateRoundedIcon />,
};

export const SortDropdown = ({
  value,
  onChange,
  isMobile = false,
}: SortDropdownProps) => {
  const { t } = useTranslation(['core']);

  const handleChange = (event: SelectChangeEvent) => {
    onChange(event.target.value as SortOption);
  };

  // Sort options alphabetically based on translated labels
  const sortedOptions = useMemo(() => {
    return SORT_OPTIONS.map((option) => ({
      value: option,
      label: t(`core:sort.${option}`, {
        postProcess: 'capitalizeFirstChar',
      }),
    })).sort((a, b) => a.label.localeCompare(b.label));
  }, [t]);

  const label = t('core:filter.sort_by', {
    postProcess: 'capitalizeFirstChar',
  });

  if (isMobile) {
    return (
      <MobileLabeledSelect
        id="sort-select"
        label={label}
        value={value}
        onChange={handleChange}
        options={sortedOptions.map((option) => ({
          ...option,
          icon: SORT_ICONS[option.value],
        }))}
      />
    );
  }

  return (
    <StyledFormControl isMobile={isMobile} size="small">
      <InputLabel id="sort-select-label">{label}</InputLabel>
      <Select
        labelId="sort-select-label"
        id="sort-select"
        value={value}
        label={label}
        onChange={handleChange}
      >
        {sortedOptions.map((option) => (
          <MenuItem key={option.value} value={option.value}>
            {option.label}
          </MenuItem>
        ))}
      </Select>
    </StyledFormControl>
  );
};
