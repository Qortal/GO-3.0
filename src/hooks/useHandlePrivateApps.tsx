import { useState } from 'react';
import { executeEvent } from '../utils/events';
import { getBaseApiReact } from '../App';
import { createEndpoint } from '../background/background.ts';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
  settingsLocalLastUpdatedAtom,
  sortablePinnedAppsAtom,
} from '../atoms/global';
import { buildPrivateAppDataUrl } from '../components/Apps/privateAppMetadata';
import type {
  PrivateAppPublish,
  PublishedVersion,
} from '../components/Apps/privateAppPublish';
import { base64ToUint8Array } from '../qdn/encryption/group-encryption';
import { uint8ArrayToObject } from '../encryption/encryption.ts';
import { isValidBase64 } from '../utils/decode.ts';
import {
  buildPrivateAppOnDevice,
  canBuildPrivateAppsOnDevice,
} from '../plugins/PrivateQappHost';
import { useSetAtom, useStore } from 'jotai';
import { useTranslation } from 'react-i18next';
import type { PinnedApp } from '../utils/pinnedAppsSettings';
import {
  getPinnedAppsAccount,
  savePinnedAppsFor,
} from '../utils/pinnedAppsStorage';
import {
  isPinOfPrivateApp,
  pinIsUpToDate,
  upsertPrivatePinnedApp,
} from './privatePinnedApps';
import {
  beforePublicNodeOpen,
  observePublicNodeFetch,
} from '../publicNode/publicNodeWatch';

/** What the node answers for a preview it built: /render/hash/<hash>?secret=<secret>. */
const NODE_PREVIEW_PATH =
  /^\/render\/hash\/[1-9A-HJ-NP-Za-km-z]+\?secret=[1-9A-HJ-NP-Za-km-z]+$/;

/** Loads from the public node tell GO's node watch how it is doing. */
const nodeFetch = observePublicNodeFetch((input: string) => fetch(input));

export type OpenPrivateAppOptions = {
  /** Shows how far it is, instead of the message at the edge of the screen. */
  onProgress?: (message: string) => void;
  /** Shows why it did not open, likewise. */
  onError?: (message: string) => void;
};

export const useHandlePrivateApps = () => {
  const [status, setStatus] = useState('');
  const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);
  const setInfoSnackCustom = useSetAtom(infoSnackGlobalAtom);
  const store = useStore();
  const setSettingsLocalLastUpdated = useSetAtom(settingsLocalLastUpdatedAtom);
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);

  /**
   * The address to show the decrypted app at. On Android GO builds it itself
   * and serves it from memory (plugins/PrivateQappHost): a public node cannot
   * build it (that takes the node's API key) and no node sees it decrypted.
   * Elsewhere the node builds a preview, which needs a node with its API key.
   */
  const buildPrivateApp = async (
    name: string,
    appBase64: string
  ): Promise<string> => {
    if (canBuildPrivateAppsOnDevice()) {
      try {
        return (await buildPrivateAppOnDevice(getBaseApiReact(), appBase64))
          .url;
      } catch (error) {
        console.warn('Private Q-App not built on this device', error);
        throw new Error(
          t('core:message.error.build_app', {
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
    }

    const endpoint = await createEndpoint(
      `/arbitrary/APP/${encodeURIComponent(name)}/zip?preview=true`
    );
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
      },
      body: appBase64,
    });
    const previewPath = response.ok ? (await response.text()).trim() : '';
    if (!NODE_PREVIEW_PATH.test(previewPath)) {
      const needsKey = response.status === 401 || response.status === 403;
      throw new Error(
        t(
          needsKey
            ? 'core:message.error.private_app_needs_own_node'
            : 'core:message.error.build_app',
          { postProcess: 'capitalizeFirstChar' }
        )
      );
    }
    // The node authorizes its own preview, so the frame's address carries
    // no API key (createEndpoint would add it, for the app to read).
    return `${getBaseApiReact()}${previewPath}`;
  };

  /**
   * The app's pin shows the name and logo the app has now, and opens it with
   * the group it is encrypted for now: a pin from QDN comes without a logo,
   * and a new version may have others. Only for the account that opened it,
   * while it is signed in. Pinning it is a change to save to QDN, as is a new
   * version published here; what a plain opening finds out is not.
   *
   * `publishedAt` is known only for a version published here. The pin keeps it
   * for as long as it shows that version (see isPinnedVersionCurrent).
   */
  const keepPinUpToDate = (
    account: string | null,
    properties,
    {
      addPin = false,
      isChange,
      publishedAt,
    }: { addPin?: boolean; isChange: boolean; publishedAt?: number }
  ) => {
    if (getPinnedAppsAccount() !== account) return;
    const pins = (store.get(sortablePinnedAppsAtom) ?? []) as PinnedApp[];
    const pinsOfApp = pins.filter((pin) => isPinOfPrivateApp(pin, properties));
    if (!addPin && pinsOfApp.length === 0) return;
    const isSame =
      pinsOfApp.length === 1 && pinIsUpToDate(pinsOfApp[0], properties);
    const keptTime = pinsOfApp[0]?.privateAppProperties?.publishedAt;
    const time = publishedAt ?? (isSame ? keptTime : undefined);
    if (isSame && time === keptTime) return;
    const next = upsertPrivatePinnedApp(pins, {
      isPrivate: true,
      isPreview: true,
      privateAppProperties: { ...properties, publishedAt: time },
    });
    const isToSave = isChange && !isSame;
    store.set(sortablePinnedAppsAtom, next as never);
    savePinnedAppsFor(account ?? '', next, localStorage, {
      keepTime: !isToSave,
    });
    if (isToSave) setSettingsLocalLastUpdated(Date.now());
  };

  /**
   * A version `account` just published: the app's pin, if there is one, shows
   * its name and logo and opens it with its group, whether or not it opens.
   */
  const showPublishedOnPin = (
    account: string | null,
    app: PrivateAppPublish,
    { logo, publishedAt }: PublishedVersion
  ) =>
    keepPinUpToDate(
      account,
      {
        identifier: app.identifier,
        service: app.service,
        name: app.name,
        groupId: app.groupId,
        logo: `data:image/png;base64,${logo}`,
        appName: app.appName,
      },
      { isChange: true, publishedAt }
    );

  /** True once the app is open in a tab; what kept it from that is shown. */
  const openApp = async (
    privateAppProperties,
    addToPinnedApps,
    setLoadingStatePrivateApp?: (message: string) => void,
    options: OpenPrivateAppOptions = {}
  ): Promise<boolean> => {
    const { onError, onProgress } = options;
    const showProgress = (message: string) => {
      if (onProgress) {
        onProgress(message);
        return;
      }
      setOpenSnackGlobal(true);
      setInfoSnackCustom({ type: 'info', message, duration: null });
    };
    const account = getPinnedAppsAccount();
    // GO on the public node: while it is down the app waits for it, named in
    // the "public node unavailable" window, and opens once the node is back.
    // Whoever asked is told that and is done: what opens it later speaks
    // through the messages at the edge of the screen.
    if (
      !beforePublicNodeOpen({
        service: privateAppProperties?.service || 'APP',
        name: privateAppProperties?.appName || privateAppProperties?.name,
        retry: () => {
          openApp(
            privateAppProperties,
            addToPinnedApps,
            setLoadingStatePrivateApp
          ).catch(() => {
            /* openApp shows its own errors */
          });
        },
      })
    ) {
      onError?.(
        t('core:public_node_down.body_open', {
          app: privateAppProperties?.appName || privateAppProperties?.name,
        })
      );
      return false;
    }
    try {
      if (setLoadingStatePrivateApp) {
        setLoadingStatePrivateApp(
          t('core:message.generic.downloading_decrypting_app', {
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
      showProgress(
        t(
          onProgress
            ? 'core:message.generic.downloading_decrypting_app'
            : 'core:message.generic.fetching_data',
          { postProcess: 'capitalizeFirstChar' }
        )
      );
      const urlData = buildPrivateAppDataUrl(
        getBaseApiReact(),
        privateAppProperties
      );
      let data;
      try {
        const responseData = await nodeFetch(urlData);
        // A node that cannot get the app answers with an error (a public node
        // often: 404 "Data unavailable"); never treat that text as the app.
        data = responseData?.ok ? (await responseData.text()).trim() : '';
        if (!data || !isValidBase64(data)) {
          throw new Error(
            t('core:message.error.private_app_not_available', {
              postProcess: 'capitalizeFirstChar',
            })
          );
        }
      } catch (error) {
        if (setLoadingStatePrivateApp) {
          setLoadingStatePrivateApp(
            t('core:message.error.download_private_app', {
              postProcess: 'capitalizeFirstChar',
            })
          );
        }
        throw error;
      }

      let decryptedData;
      try {
        decryptedData = await window.sendMessage('DECRYPT_QORTAL_GROUP_DATA', {
          base64: data,
          groupId: privateAppProperties?.groupId,
        });
        if (decryptedData?.error) {
          if (setLoadingStatePrivateApp) {
            setLoadingStatePrivateApp(
              t('core:message.error.decrypt_app', {
                postProcess: 'capitalizeFirstChar',
              })
            );
          }
          throw new Error(decryptedData?.error);
        }
      } catch (error) {
        if (setLoadingStatePrivateApp) {
          setLoadingStatePrivateApp(
            t('core:message.error.decrypt_app', {
              postProcess: 'capitalizeFirstChar',
            })
          );
        }
        throw error;
      }

      try {
        const convertToUint = base64ToUint8Array(decryptedData);
        const UintToObject = uint8ArrayToObject(convertToUint);

        if (decryptedData) {
          if (typeof UintToObject?.app !== 'string' || !UintToObject.app) {
            throw new Error(
              t('core:message.error.build_app', {
                postProcess: 'capitalizeFirstChar',
              })
            );
          }
          showProgress(
            t('core:message.generic.building_app', {
              postProcess: 'capitalizeFirstChar',
            })
          );

          const previewUrl = await buildPrivateApp(
            privateAppProperties?.name,
            UintToObject.app
          );

          // Refresh builds the app again (on the phone: a new address, so the
          // frame reloads) and AppsDesktop swaps the tab's address.
          const refreshFunc = async (tabId) => {
            try {
              setOpenSnackGlobal(true);
              setInfoSnackCustom({
                type: 'info',
                message: t('core:message.generic.building_app', {
                  postProcess: 'capitalizeFirstChar',
                }),
              });
              executeEvent('updateAppUrl', {
                tabId,
                url: await buildPrivateApp(
                  privateAppProperties?.name,
                  UintToObject.app
                ),
              });
            } catch (error) {
              setOpenSnackGlobal(true);
              setInfoSnackCustom({
                type: 'error',
                message:
                  error?.message ||
                  t('core:message.error.build_app', {
                    postProcess: 'capitalizeFirstChar',
                  }),
              });
            }
          };

          const appName = UintToObject?.name;
          const logo = UintToObject?.logo
            ? `data:image/png;base64,${UintToObject?.logo}`
            : null;

          const properties = { ...privateAppProperties, logo, appName };

          const dataBody = {
            url: previewUrl,
            isPreview: true,
            isPrivate: true,
            // Lift identity to top-level so session restore, tab keys, and
            // qortal:// URLs survive APK refresh without privateAppProperties-only lookups.
            service: privateAppProperties?.service || 'APP',
            name: privateAppProperties?.name,
            identifier: privateAppProperties?.identifier,
            label: appName || privateAppProperties?.name,
            privateAppProperties: properties,
            filePath: '',
            refreshFunc: (tabId) => {
              void refreshFunc(tabId);
            },
          };
          executeEvent('addTab', {
            data: dataBody,
          });
          setOpenSnackGlobal(true);
          setInfoSnackCustom({
            type: 'success',
            message: t('core:message.generic.opened', {
              postProcess: 'capitalizeFirstChar',
            }),
          });
          if (setLoadingStatePrivateApp) {
            setLoadingStatePrivateApp(``);
          }
          keepPinUpToDate(account, properties, {
            addPin: addToPinnedApps,
            isChange: addToPinnedApps,
          });
          return true;
        }
      } catch (error) {
        if (setLoadingStatePrivateApp) {
          setLoadingStatePrivateApp(
            `Error! ${
              error?.message ||
              t('core:message.error.build_app', {
                postProcess: 'capitalizeFirstChar',
              })
            }`
          );
        }
        throw error;
      }
    } catch (error) {
      const message =
        error?.message ||
        t('core:message.error.fetch_app', {
          postProcess: 'capitalizeFirstChar',
        });
      if (onError) {
        onError(message);
      } else {
        setOpenSnackGlobal(true);
        setInfoSnackCustom({ type: 'error', message });
      }
    }
    return false;
  };
  return {
    openApp,
    showPublishedOnPin,
    status,
  };
};
