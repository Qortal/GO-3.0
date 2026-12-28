import { objectToBase64 } from '../../qdn/encryption/group-encryption';
import { publishTimeLimitMs } from '../../qdn/publish/publishProgress';
import { fileToBase64 } from '../../utils/fileReading';
import { buildPrivateAppDescription } from './privateAppMetadata';

/** Private apps are encrypted, so they go to QDN as plain documents. */
export const PRIVATE_APP_SERVICE = 'DOCUMENT';

export const PRIVATE_APP_MAX_ZIP_MB = 50;
export const PRIVATE_APP_MAX_ZIP_BYTES = PRIVATE_APP_MAX_ZIP_MB * 1024 * 1024;

export type PrivateAppPublish = {
  /** The Qortal name it is published under. */
  name: string;
  service: string;
  identifier: string;
  /** The group whose members can open it. */
  groupId: number;
  appName: string;
  zip: Blob;
  /** A picked picture, or the published app's logo as it stands in it. */
  logo: Blob | string;
};

/** What a publish put on QDN, for the app's pin. */
export type PublishedVersion = {
  /** Base64 picture, as it stands in the app. */
  logo: string;
  /** The time QDN lists the version with, when the node told it. */
  publishedAt?: number;
};

export type PrivateAppPublishStep = 'preparing' | 'encrypting' | 'publishing';

/** The background's answer, with what went wrong as an Error. */
const answerOf = async (
  action: string,
  payload: object,
  ...timeLimitMs: number[]
): Promise<any> => {
  const response: any = await window.sendMessage(
    action,
    payload,
    ...timeLimitMs
  );
  if (response?.error) throw new Error(String(response.error));
  return response;
};

/** The app, its logo and its name as one base64 text, still readable. */
const packPrivateApp = async (
  { appName, zip }: PrivateAppPublish,
  logo: string
): Promise<string> => {
  const base64App = (await fileToBase64(zip)) as string;
  return (await objectToBase64({
    app: base64App,
    logo,
    name: appName,
  })) as string;
};

/**
 * Encrypts a private app for its group and publishes it. The desktop Hub
 * reads what this writes and the other way round: the packed app, and the
 * description that lists it among the account's private apps.
 */
export const publishPrivateApp = async (
  app: PrivateAppPublish,
  onStep?: (step: PrivateAppPublishStep) => void
): Promise<PublishedVersion> => {
  onStep?.('preparing');
  const logo =
    typeof app.logo === 'string'
      ? app.logo
      : ((await fileToBase64(app.logo)) as string);
  // The packed app is as large as the zip and a third: it is handed on, not
  // kept here.
  const encrypted = await packPrivateApp(app, logo).then((base64) => {
    onStep?.('encrypting');
    return answerOf('ENCRYPT_QORTAL_GROUP_DATA', {
      base64,
      groupId: app.groupId,
    });
  });
  onStep?.('publishing');
  const transaction = await answerOf(
    'publishOnQDN',
    {
      data: encrypted,
      identifier: app.identifier,
      service: app.service,
      uploadType: 'base64',
      name: app.name,
      description: buildPrivateAppDescription(app.groupId),
    },
    publishTimeLimitMs((String(encrypted).length * 3) / 4)
  );
  return { logo, publishedAt: Number(transaction?.timestamp) || undefined };
};
