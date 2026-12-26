import { ListItemIcon, ListItemText, MenuItem } from '@mui/material';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import { useBlockUserToggle } from '../../hooks/useBlockUserToggle';

type ReticulumBlockUserActionProps = {
  address?: string;
  handleClose: () => void;
  menuItemSx?: object;
  name?: string;
};

export const ReticulumBlockUserAction = ({
  address,
  handleClose,
  menuItemSx,
  name,
}: ReticulumBlockUserActionProps) => {
  const { canBlock, isBlocked, label, toggleBlock } = useBlockUserToggle(
    address,
    name,
    handleClose
  );
  if (!canBlock) return null;

  return (
    <MenuItem
      onClick={() => void toggleBlock()}
      sx={{
        ...menuItemSx,
        ...(!isBlocked && {
          color: 'error.main',
          '& .MuiListItemIcon-root': { color: 'error.main', minWidth: 30 },
        }),
      }}
    >
      <ListItemIcon>
        <BlockRoundedIcon />
      </ListItemIcon>
      <ListItemText primary={label} />
    </MenuItem>
  );
};
