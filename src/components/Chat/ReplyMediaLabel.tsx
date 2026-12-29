import { useTranslation } from 'react-i18next';
import { FileNameWithExtension } from './FileNameWithExtension';
import { type ReplyMedia, replyMediaLabelKey } from './replyMedia';

/** What a quoted message without words is: "Photo", or its file's name. */
export const ReplyMediaLabel = ({ media }: { media: ReplyMedia }) => {
  const { t } = useTranslation(['core']);
  const label = t(replyMediaLabelKey(media.kind), {
    postProcess: 'capitalizeFirstChar',
  });
  return media.kind === 'file' ? (
    <FileNameWithExtension name={media.fileName} fallback={label} />
  ) : (
    <>{label}</>
  );
};
