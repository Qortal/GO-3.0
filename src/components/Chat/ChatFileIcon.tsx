import { type SxProps, type Theme } from '@mui/material';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import FolderZipRoundedIcon from '@mui/icons-material/FolderZipRounded';
import GraphicEqRoundedIcon from '@mui/icons-material/GraphicEqRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import { cleanFileName } from '../../utils/receivedFileName';
import { mediaKindOf } from './chatMediaGallery';

const SOUND_NAME = /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i;
const PACKED_TYPE = /zip|compressed|x-tar|x-rar|7z/;
const PACKED_NAME = /\.(7z|bz2|gz|rar|tar|tgz|xz|zip)$/i;
const WRITTEN_TYPE = /^text\/|word|document|sheet|present/;
const WRITTEN_NAME = /\.(csv|docx?|md|odp|ods|odt|pptx?|rtf|txt|xlsx?)$/i;

const iconOf = (type: string, name: string) => {
  const media = mediaKindOf(type, name);
  if (media === 'image') return ImageRoundedIcon;
  if (media === 'video') return VideocamRoundedIcon;
  if (type.startsWith('audio/') || SOUND_NAME.test(name)) {
    return GraphicEqRoundedIcon;
  }
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) {
    return PictureAsPdfRoundedIcon;
  }
  if (PACKED_TYPE.test(type) || PACKED_NAME.test(name)) {
    return FolderZipRoundedIcon;
  }
  if (WRITTEN_TYPE.test(type) || WRITTEN_NAME.test(name)) {
    return DescriptionRoundedIcon;
  }
  return InsertDriveFileRoundedIcon;
};

type ChatFileIconProps = {
  fileName?: string;
  mimeType?: string;
  sx?: SxProps<Theme>;
};

/** The sign for what kind of file came with a message. */
export const ChatFileIcon = ({ fileName, mimeType, sx }: ChatFileIconProps) => {
  const Icon = iconOf((mimeType ?? '').toLowerCase(), cleanFileName(fileName));
  return <Icon aria-hidden sx={sx} />;
};
