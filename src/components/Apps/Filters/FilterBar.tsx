import { Box, styled } from '@mui/material';
import { SortDropdown, SortOption } from './SortDropdown';
import { CategoryFilter } from './CategoryFilter';
import { StatusFilter, StatusFilterOption } from './StatusFilter';

const FilterBarContainer = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ isMobile }) => ({
  alignItems: 'center',
  display: 'flex',
  justifyContent: isMobile ? 'stretch' : 'center',
  marginBottom: isMobile ? '20px' : '20px',
  width: '100%',
}));

const FiltersRow = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ isMobile }) => ({
  alignItems: isMobile ? 'stretch' : 'center',
  display: isMobile ? 'grid' : 'flex',
  gap: isMobile ? '8px' : '12px',
  // The sort orders have the longest names.
  gridTemplateColumns: isMobile
    ? 'minmax(0, 1.35fr) minmax(0, 1.1fr) minmax(0, 1fr)'
    : undefined,
  flexWrap: isMobile ? undefined : 'wrap',
  width: '100%',
}));

interface FilterBarProps {
  sortValue: SortOption;
  onSortChange: (value: SortOption) => void;
  categoryValue: string;
  onCategoryChange: (value: string) => void;
  categories: Array<{ id: string; name: string }>;
  categoryCounts?: Record<string, number>;
  statusValue: StatusFilterOption;
  onStatusChange: (value: StatusFilterOption) => void;
  isMobile?: boolean;
}

export const FilterBar = ({
  sortValue,
  onSortChange,
  categoryValue,
  onCategoryChange,
  categories,
  categoryCounts,
  statusValue,
  onStatusChange,
  isMobile = false,
}: FilterBarProps) => {
  return (
    <FilterBarContainer isMobile={isMobile}>
      <FiltersRow isMobile={isMobile}>
        <SortDropdown
          isMobile={isMobile}
          value={sortValue}
          onChange={onSortChange}
        />
        <CategoryFilter
          isMobile={isMobile}
          value={categoryValue}
          onChange={onCategoryChange}
          categories={categories}
          counts={categoryCounts}
        />
        <StatusFilter
          isMobile={isMobile}
          value={statusValue}
          onChange={onStatusChange}
        />
      </FiltersRow>
    </FilterBarContainer>
  );
};
