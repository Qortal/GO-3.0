import {
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  SelectChangeEvent,
  styled,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { getCategoryIcon } from '../config/categoryIcons';
import { MobileLabeledSelect } from './MobileLabeledSelect';

interface CategoryFilterProps {
  value: string;
  onChange: (value: string) => void;
  categories: Array<{ id: string; name: string }>;
  /** Phones: how many apps each has, `all` for all of them. */
  counts?: Record<string, number>;
  isMobile?: boolean;
}

const StyledFormControl = styled(FormControl, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ isMobile }) => ({
  flex: isMobile ? '1 1 0' : undefined,
  minWidth: isMobile ? 0 : '140px',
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

export const CategoryFilter = ({
  value,
  onChange,
  categories,
  counts,
  isMobile = false,
}: CategoryFilterProps) => {
  const { t } = useTranslation(['core']);

  const handleChange = (event: SelectChangeEvent) => {
    onChange(event.target.value);
  };

  const label = t('core:category', {
    postProcess: 'capitalizeFirstChar',
  });

  if (isMobile) {
    return (
      <MobileLabeledSelect
        id="category-filter"
        label={label}
        value={value}
        isActive={value !== 'all'}
        onChange={handleChange}
        options={[
          {
            value: 'all',
            label: t('core:filter.all', {
              postProcess: 'capitalizeFirstChar',
            }),
          },
          ...categories.map(({ id, name }) => ({ value: id, label: name })),
        ].map((option) => ({
          ...option,
          count: counts ? (counts[option.value] ?? 0) : undefined,
          icon: getCategoryIcon(option.value),
        }))}
      />
    );
  }

  return (
    <StyledFormControl isMobile={isMobile} size="small">
      <InputLabel id="category-filter-label">{label}</InputLabel>
      <Select
        labelId="category-filter-label"
        id="category-filter"
        value={value}
        label={label}
        onChange={handleChange}
      >
        <MenuItem value="all">
          {t('core:filter.all', { postProcess: 'capitalizeFirstChar' })}
        </MenuItem>
        {categories.map((category) => (
          <MenuItem key={category.id} value={category.id}>
            {category.name}
          </MenuItem>
        ))}
      </Select>
    </StyledFormControl>
  );
};
