// @ts-nocheck

import { Buffer } from 'buffer';
import i18n from 'i18next';
import Base58 from '../../encryption/Base58';
import nacl from '../../encryption/nacl-fast';
import utils from '../../utils/utils';
import { createEndpoint, getBaseApi } from '../../background/background';
import { getData } from '../../utils/chromeStorage';
import { executeEvent } from '../../utils/events';
import { fileToBase64 } from '../../utils/fileReading';
import {
  PublishAbortedError,
  throwIfPublishAborted,
} from '../../utils/publishAbort';
import { takeStreamedChunkUpload } from '../../utils/streamedChunkUpload';
import { qdnResourcePath } from '../../utils/qdnPath';
import {
  fetchFromNode,
  hasNothingToFinalize,
  isAlreadyOnNode,
  isCoreFailure,
  isNodeApiKeyRequiredError,
  isNodeKeyRefusal,
  isNoRoomForMore,
  NodeApiKeyRequiredError,
  nodeAnswerError,
  NodeNoAnswerError,
  NodeRefusalError,
  noAnswerError,
  refusalBody,
} from './nodeAnswer';
import { base64PartSource, isBase64Zip } from './base64Upload';
import {
  CHUNK_PART_NAME,
  QDN_PUBLISH_CHUNK_BYTES,
  type PublishProgress,
} from './publishProgress';
import {
  canTryAgainByItself,
  waitUnlessCancelled,
  withSendAgain,
} from './tryAgain';
import { endpointOnNode, nodeInUse, throwIfNodeChanged } from './uploadNode';
import {
  checkPublishRequest,
  isNodeTxRefusal,
  publishBytesToSign,
} from '../../transactions/nodeTxCheck';
import { noteSentTransaction } from '../../transactions/sentTransactions';
import publicKeyToAddress from '../../utils/generateWallet/publicKeyToAddress';
import aesjs from 'aes-js';

/**
 * How often a transaction the node has no room for is sent again, and for how
 * long at most: a block comes about once a minute.
 */
const NO_ROOM_RETRY_MS = 15_000;
const NO_ROOM_WAIT_MS = 20 * 60_000;

async function encryptAesCtrChunkWithFallback(
  keyBytes,
  ivBytes,
  blockOffset,
  plaintext
) {
  // Try WebCrypto first
  if (crypto?.subtle) {
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        keyBytes,
        { name: 'AES-CTR' },
        false,
        ['encrypt']
      );

      const counter = deriveCtrCounter(ivBytes, blockOffset);

      const encrypted = await crypto.subtle.encrypt(
        {
          name: 'AES-CTR',
          counter,
          length: 128,
        },
        cryptoKey,
        plaintext
      );

      return new Uint8Array(encrypted);
    } catch (e) {
      console.warn('WebCrypto AES-CTR failed, falling back:', e);
    }
  }

  // Fallback using aes-js (make sure you imported aes-js above)
  return fallbackEncryptCtr(keyBytes, ivBytes, blockOffset, plaintext);
}

function deriveCtrCounter(iv, blockOffset) {
  const counter = new Uint8Array(iv);
  let carry = blockOffset;

  for (let i = 15; i >= 0 && carry > 0n; i--) {
    const sum = BigInt(counter[i]) + (carry & 0xffn);
    counter[i] = Number(sum & 0xffn);
    carry = (carry >> 8n) + (sum >> 8n);
  }
  return counter;
}

// fallback using aes-js
function fallbackEncryptCtr(keyBytes, ivBytes, blockOffset, plaintext) {
  const counter = deriveCtrCounter(ivBytes, blockOffset);
  const aesCtr = new aesjs.ModeOfOperation.ctr(
    keyBytes,
    new aesjs.Counter(counter)
  );
  const encrypted = aesCtr.encrypt(plaintext);
  return new Uint8Array(encrypted);
}

export async function reusableGet(endpoint) {
  const validApi = await getBaseApi();

  const response = await fetchFromNode(validApi + endpoint);
  const data = await response.json();
  return data;
}

/** The node's own copy of a transaction it holds, or null if not read. */
async function transactionOnNode(signature) {
  try {
    const tx = await reusableGet(`/transactions/signature/${signature}`);
    return tx?.signature === signature ? tx : null;
  } catch {
    return null;
  }
}

async function reusablePost(endpoint, _body) {
  // const validApi = await findUsableApi();
  const url = await createEndpoint(endpoint);
  const response = await fetchFromNode(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: _body,
  });
  if (!response.ok) {
    throw nodeAnswerError(response.status, await refusalBody(response));
  }
  let data;
  try {
    data = await response.clone().json();
  } catch (e) {
    try {
      data = await response.text();
    } catch (error) {
      // Cut off on the way: no answer, as when the request itself fails.
      throw noAnswerError(error);
    }
  }
  return data;
}

async function reusablePostStream(url, _body) {
  const headers = {};

  const response = await fetchFromNode(url, {
    method: 'POST',
    headers,
    body: _body,
  });

  return response; // return the actual response so calling code can use response.ok
}

/**
 * How many parts of an upload a node may still hold, by node and address. The
 * node joins every part it finds there, so what a stopped upload left behind
 * would end up after the data of a shorter one.
 */
const partsOnNode = new Map<string, number>();

async function uploadChunkWithRetry(
  node: string,
  endpoint,
  formData,
  index,
  maxRetries = 3,
  onRetry?: () => void
) {
  const key = `${node}${endpoint}`;
  let attempt = 0;
  while (attempt < maxRetries) {
    // Before each try: another node may have been chosen during the wait.
    const url = await endpointOnNode(node, endpoint);
    // Noted before it goes: the node may keep a part whose answer gets lost.
    partsOnNode.set(key, Math.max(partsOnNode.get(key) ?? 0, index + 1));
    try {
      const response = await reusablePostStream(url, formData);
      if (!response.ok) {
        throw nodeAnswerError(response.status, await refusalBody(response));
      }
      return; // Success
    } catch (err) {
      // Only a node that did not answer is asked again: one that refused
      // (no API key, a bad request) would refuse again.
      if (!(err instanceof NodeNoAnswerError)) throw err;
      attempt++;
      console.warn(
        `Chunk ${index} failed (attempt ${attempt}): ${err.message}`
      );
      if (attempt >= maxRetries) {
        throw new NodeNoAnswerError(
          `Chunk ${index} failed after ${maxRetries} attempts`
        );
      }
      onRetry?.();
      // Wait 25 seconds before next retry
      await new Promise((res) => setTimeout(res, 25_000));
    }
  }
}

async function resuablePostRetry(
  endpoint,
  body,
  maxRetries = 3,
  appInfo,
  resourceInfo,
  onRetry?: () => void
) {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      const response = await reusablePost(endpoint, body);

      return response;
    } catch (err) {
      // Only a node that did not answer is asked again: one that refused
      // (no API key, a bad request) would refuse again.
      if (!(err instanceof NodeNoAnswerError)) throw err;
      attempt++;
      if (attempt >= maxRetries) {
        const message = err.message || `Failed to make request`;
        // Another try of the whole upload would end the same.
        if (endpoint.startsWith('/arbitrary/') && isCoreFailure(message)) {
          throw new NodeRefusalError(message, 500);
        }
        throw new NodeNoAnswerError(message);
      }
      if (appInfo?.tabId && resourceInfo) {
        executeEvent('receiveChunks', {
          tabId: appInfo.tabId,
          publishLocation: {
            name: resourceInfo?.name,
            identifier: resourceInfo?.identifier,
            service: resourceInfo?.service,
          },
          retry: true,
        });
      }
      onRetry?.();
      // Wait 10 seconds before next retry
      await new Promise((res) => setTimeout(res, 25_000));
    }
  }
}

async function getKeyPair() {
  const res = await getData<any>('keyPair').catch(() => null);
  if (res) {
    return res;
  } else {
    throw new Error('Wallet not authenticated');
  }
}

export const publishData = async ({
  beforeSigning,
  category,
  data,
  description,
  feeAmount,
  filename,
  identifier,
  registeredName,
  service,
  tag1,
  tag2,
  tag3,
  tag4,
  tag5,
  title,
  uploadType,
  withFee,
  appInfo,
  encryption,
  onProgress,
  // Until when a node without room for the transaction may be waited for.
  // Only for a publish GO's window shows; without it there is no waiting.
  waitForRoomUntil,
}: any) => {
  // GO's publish window must never break a publish.
  const report = (progress: PublishProgress) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress(progress);
    } catch {
      /* ignore */
    }
  };
  const reportRetry = () => report({ stage: 'retrying' });

  const validateName = async (receiverName: string) => {
    return await reusableGet(`/names/${receiverName}`);
  };

  // A17: what GO asks the node to build; set where `?fee=` is written.
  let publishRequest = null;
  // The node that has the parts of the file; null when it goes in one piece.
  let partsNode: string | null = null;
  // A17: the node's transaction must be the one asked for; GO works out the
  // bytes to sign and the node's /transactions/convert answer must agree
  // (transactions/nodeTxCheck.ts).
  const convertBytesForSigning = async (transactionBytesBase58: string) =>
    publishBytesToSign(transactionBytesBase58, {
      request: publishRequest,
      publicKey: (await getKeyPair()).publicKey,
      nodeConvert: (bytes: string) =>
        resuablePostRetry(
          '/transactions/convert',
          bytes,
          3,
          appInfo,
          { identifier, name: registeredName, service },
          reportRetry
        ),
    });

  const getArbitraryFee = async () => {
    const timestamp = Date.now();

    let fee = await reusableGet(
      `/transactions/unitfee?txType=ARBITRARY&timestamp=${timestamp}`
    );

    return {
      timestamp,
      fee: Number(fee),
      feeToShow: (Number(fee) / 1e8).toFixed(8),
    };
  };

  const signArbitraryWithFee = (
    arbitraryBytesBase58,
    arbitraryBytesForSigningBase58,
    keyPair
  ) => {
    if (!arbitraryBytesBase58) {
      throw new Error('ArbitraryBytesBase58 not defined'); // TODO translate
    }

    if (!keyPair) {
      throw new Error('keyPair not defined');
    }

    const arbitraryBytes = Base58.decode(arbitraryBytesBase58);
    const _arbitraryBytesBuffer = Object.keys(arbitraryBytes).map(
      function (key) {
        return arbitraryBytes[key];
      }
    );
    const arbitraryBytesBuffer = new Uint8Array(_arbitraryBytesBuffer);
    const arbitraryBytesForSigning = Base58.decode(
      arbitraryBytesForSigningBase58
    );
    const _arbitraryBytesForSigningBuffer = Object.keys(
      arbitraryBytesForSigning
    ).map(function (key) {
      return arbitraryBytesForSigning[key];
    });
    const arbitraryBytesForSigningBuffer = new Uint8Array(
      _arbitraryBytesForSigningBuffer
    );
    const signature = nacl.sign.detached(
      arbitraryBytesForSigningBuffer,
      keyPair.privateKey
    );

    return utils.appendBuffer(arbitraryBytesBuffer, signature);
  };

  // The node takes only so many transactions of one account at a time (25 as
  // Core comes). The next one is sent again, as it is signed, until a block
  // took some of them: nothing is uploaded or paid for twice.
  const processOnceThereIsRoom = async (signedBytes, node, signer) => {
    const giveUpAt = Math.min(
      Date.now() + NO_ROOM_WAIT_MS,
      waitForRoomUntil ?? 0
    );
    for (;;) {
      try {
        return await resuablePostRetry(
          '/transactions/process?apiVersion=2',
          signedBytes,
          3,
          appInfo,
          { identifier, name: registeredName, service },
          reportRetry
        );
      } catch (error) {
        if (!isNoRoomForMore(error) || Date.now() >= giveUpAt) throw error;
        report({ stage: 'waiting-for-block' });
        await waitUnlessCancelled(NO_ROOM_RETRY_MS);
        // Another node has none of the files, and what an account signed is
        // not sent once it has signed out.
        const signedIn = await getKeyPair().then(
          (keys) => keys.publicKey,
          () => null
        );
        if (signedIn !== signer || (await nodeInUse()) !== node) throw error;
      }
    }
  };

  const reportPublished = () => {
    report({ stage: 'published' });
    if (appInfo?.tabId) {
      executeEvent('receiveChunks', {
        tabId: appInfo.tabId,
        publishLocation: {
          name: registeredName,
          identifier,
          service,
        },
        processed: true,
      });
    }
  };

  const processTransactionVersion2 = async (bytes, publicKey) => {
    const sentAt = Date.now();
    const node = await nodeInUse();
    let answer;
    try {
      answer = await processOnceThereIsRoom(
        Base58.encode(bytes),
        node,
        Base58.encode(publicKey)
      );
    } catch (error) {
      if (error instanceof NodeNoAnswerError || isNoRoomForMore(error)) {
        throw withSendAgain(error, async () => {
          report({ stage: 'processing' });
          if ((await nodeInUse()) === node) {
            const taken = await processTransactionVersion2(bytes, publicKey);
            reportPublished();
            return taken;
          }
          const known = await transactionOnNode(
            Base58.encode(bytes.slice(-64))
          );
          if (known) {
            noteSentTransaction(known);
            reportPublished();
            return known;
          }
          // The other node had no room for it, so it is nowhere: start over
          // here. One that never answered may have taken it and passed it on:
          // signing another would pay twice.
          if (isNoRoomForMore(error)) return null;
          throw error;
        });
      }
      if (!isAlreadyOnNode(error)) throw error;
      // An earlier try reached the node and its answer was lost: the
      // transaction is there all the same (its signature is the last 64
      // bytes signed), so the publish is done, as it would be with that
      // answer. The node's own copy takes its place. If it can't be read,
      // what was signed does: the account whose key signed it (so it goes
      // only on that account's list in the window) and when it was first
      // sent.
      const signature = Base58.encode(bytes.slice(-64));
      answer = (await transactionOnNode(signature)) ?? {
        type: 'ARBITRARY',
        signature,
        creatorAddress: publicKeyToAddress(publicKey),
        timestamp: sentAt,
        name: registeredName,
        service,
        identifier,
      };
    }
    // Taken by the node: into the ongoing transactions window.
    noteSentTransaction(answer);
    return answer;
  };

  const signAndProcessWithFee = async (transactionBytesBase58: string) => {
    let convertedBytesBase58 = await convertBytesForSigning(
      transactionBytesBase58
    );

    if (convertedBytesBase58.error) {
      throw new Error('Error when signing');
    }
    // Nothing is signed for a file that another node has.
    if (partsNode !== null) await throwIfNodeChanged(partsNode);

    const resKeyPair = await getKeyPair();
    const parsedData = resKeyPair;
    // The caller's check of the key that signs (an app budget's: its own
    // account's); throwing stops the publish before it is signed.
    beforeSigning?.(parsedData.publicKey);
    const uint8PrivateKey = Base58.decode(parsedData.privateKey);
    const uint8PublicKey = Base58.decode(parsedData.publicKey);
    const keyPair = {
      privateKey: uint8PrivateKey,
      publicKey: uint8PublicKey,
    };

    let signedArbitraryBytes = signArbitraryWithFee(
      transactionBytesBase58,
      convertedBytesBase58,
      keyPair
    );
    const response = await processTransactionVersion2(
      signedArbitraryBytes,
      keyPair.publicKey
    );

    let myResponse = { error: '' };

    if (response === false) {
      throw new Error('Error when signing');
    } else {
      myResponse = response;
    }

    return myResponse;
  };

  const validate = async () => {
    let validNameRes = await validateName(registeredName);

    if (validNameRes.error) {
      throw new Error('Name not found');
    }

    let fee = null;

    if (withFee && feeAmount) {
      fee = feeAmount;
    } else if (withFee) {
      const res = await getArbitraryFee();
      if (res.fee) {
        fee = res.fee;
      } else {
        throw new Error('unable to get fee');
      }
    }

    return await signAndSend(await uploadData(registeredName, data, fee));
  };

  const signAndSend = async (transactionBytes) => {
    if (!transactionBytes || transactionBytes.error) {
      throw new Error(transactionBytes?.message || 'Error when uploading');
    } else if (transactionBytes.includes('Error 500 Internal Server Error')) {
      throw new Error('Error when uploading');
    }
    report({ stage: 'processing' });

    let signAndProcessRes;

    if (withFee) {
      signAndProcessRes = await signAndProcessWithFee(transactionBytes);
    }

    if (signAndProcessRes?.error) {
      throw new Error('Error when signing');
    }
    reportPublished();
    return signAndProcessRes;
  };

  const uploadData = async (registeredName: string, data: any, fee: number) => {
    let postBody = '';
    let urlSuffix = '';

    if (data != null) {
      if (uploadType === 'base64') {
        urlSuffix = '/base64';
      }

      if (uploadType === 'base64') {
        postBody = data;
      }
    } else {
      throw new Error('No data provided');
    }

    // Base64 text goes in one request while it is small enough for every
    // node. A longer one, and any zip, goes in parts like a file.
    const inParts =
      typeof data === 'string' &&
      (uploadType === 'zip' ||
        (uploadType === 'base64' && data.length > QDN_PUBLISH_CHUNK_BYTES))
        ? base64PartSource(data)
        : null;
    // The node unpacks a zip, and makes an empty resource of anything else
    // (a zip that was encrypted first, for one) without a word.
    if (
      uploadType === 'zip' &&
      typeof data === 'string' &&
      !(inParts && isBase64Zip(data))
    ) {
      throw new Error(
        i18n.t('question:message.error.upload', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    }

    // Each part is one path segment: a Q-App's identifier must not add
    // segments ("x/../..") to a keyed POST (E2a / GO-21).
    let uploadDataUrl = `/arbitrary/${qdnResourcePath({
      service,
      name: registeredName,
    })}`;
    let paramQueries = '';
    if (identifier?.trim().length > 0) {
      uploadDataUrl = `/arbitrary/${qdnResourcePath({
        service,
        name: registeredName,
        identifier,
      })}`;
    }

    paramQueries = paramQueries + `?fee=${fee}`;
    // A17: the fee, service, name and identifier are checked before anything
    // is uploaded; the node's transaction must match them before signing.
    try {
      publishRequest = checkPublishRequest({
        service,
        name: registeredName,
        identifier,
        fee,
      });
    } catch (error) {
      takeStreamedChunkUpload(data)?.cancel();
      throw error;
    }

    if (filename != null && filename != 'undefined') {
      paramQueries = paramQueries + '&filename=' + encodeURIComponent(filename);
    }

    if (title != null && title != 'undefined') {
      paramQueries = paramQueries + '&title=' + encodeURIComponent(title);
    }

    if (description != null && description != 'undefined') {
      paramQueries =
        paramQueries + '&description=' + encodeURIComponent(description);
    }

    if (category != null && category != 'undefined') {
      paramQueries = paramQueries + '&category=' + encodeURIComponent(category);
    }

    if (tag1 != null && tag1 != 'undefined') {
      paramQueries = paramQueries + '&tags=' + encodeURIComponent(tag1);
    }

    if (tag2 != null && tag2 != 'undefined') {
      paramQueries = paramQueries + '&tags=' + encodeURIComponent(tag2);
    }

    if (tag3 != null && tag3 != 'undefined') {
      paramQueries = paramQueries + '&tags=' + encodeURIComponent(tag3);
    }

    if (tag4 != null && tag4 != 'undefined') {
      paramQueries = paramQueries + '&tags=' + encodeURIComponent(tag4);
    }

    if (tag5 != null && tag5 != 'undefined') {
      paramQueries = paramQueries + '&tags=' + encodeURIComponent(tag5);
    }
    if (uploadType === 'zip') {
      paramQueries = paramQueries + '&isZip=' + true;
    }

    // A file given along with the base64 data is sent as the file it is.
    if (uploadType === 'base64' && !inParts && !(data instanceof Blob)) {
      if (urlSuffix) {
        uploadDataUrl = uploadDataUrl + urlSuffix;
      }

      uploadDataUrl = uploadDataUrl + paramQueries;
      if (appInfo?.tabId) {
        executeEvent('receiveChunks', {
          tabId: appInfo.tabId,
          publishLocation: {
            name: registeredName,
            identifier,
            service,
          },
          chunksSubmitted: 1,
          totalChunks: 1,
          processed: false,
          filename: filename || title || `${service}-${identifier || ''}`,
        });
      }
      report({ stage: 'uploading', sentChunks: 0, totalChunks: 1 });
      return await resuablePostRetry(
        uploadDataUrl,
        postBody,
        3,
        appInfo,
        { identifier, name: registeredName, service },
        reportRetry
      );
    }

    const file = inParts ?? data;
    // Chunks already sent while the file was still compressing.
    const streamed = takeStreamedChunkUpload(file);

    if (file?.size === 0) {
      postBody = await fileToBase64(file);
      uploadDataUrl = uploadDataUrl + '/base64';

      uploadDataUrl = uploadDataUrl + paramQueries;
      if (appInfo?.tabId) {
        executeEvent('receiveChunks', {
          tabId: appInfo.tabId,
          publishLocation: {
            name: registeredName,
            identifier,
            service,
          },
          chunksSubmitted: 1,
          totalChunks: 1,
          processed: false,
          filename: filename || title || `${service}-${identifier || ''}`,
        });
      }
      report({ stage: 'uploading', sentChunks: 0, totalChunks: 1 });
      return await resuablePostRetry(
        uploadDataUrl,
        postBody,
        3,
        appInfo,
        { identifier, name: registeredName, service },
        reportRetry
      );
    }
    // All parts go to this node, or none count.
    const node = await nodeInUse();
    partsNode = node;
    const urlCheck = `/arbitrary/check/tmp?totalSize=${file.size}`;

    const checkEndpoint = await createEndpoint(urlCheck);
    const checkRes = await fetchFromNode(checkEndpoint);
    if (!checkRes.ok) {
      if (isNodeKeyRefusal(checkRes.status, await refusalBody(checkRes))) {
        throw new NodeApiKeyRequiredError();
      }
      throw new Error('Not enough space on your hard drive');
    }

    const chunkUrl = uploadDataUrl + `/chunk`;
    const chunkSize = QDN_PUBLISH_CHUNK_BYTES;

    if (streamed && encryption == null) {
      await streamed.complete({
        file,
        chunkPath: chunkUrl,
        node,
        uploadChunk: async (chunk, index) => {
          const formData = new FormData();
          formData.append('chunk', chunk, CHUNK_PART_NAME);
          formData.append('index', index);
          await uploadChunkWithRetry(
            node,
            chunkUrl,
            formData,
            index,
            3,
            reportRetry
          );
        },
        throwIfAborted: throwIfPublishAborted,
        onProgress: (done, total) => {
          report({ stage: 'uploading', sentChunks: done, totalChunks: total });
          if (!appInfo?.tabId) return;
          executeEvent('receiveChunks', {
            tabId: appInfo.tabId,
            publishLocation: { name: registeredName, identifier, service },
            chunksSubmitted: done,
            totalChunks: total,
            processed: false,
            filename:
              file?.name ||
              filename ||
              title ||
              `${service}-${identifier || ''}`,
          });
        },
      });
      throwIfPublishAborted();
      report({ stage: 'processing' });
      return await finalizeChunkedUpload(
        node,
        uploadDataUrl,
        paramQueries,
        file.size
      );
    }
    streamed?.cancel();

    const totalChunks = Math.ceil(file.size / chunkSize);
    if (appInfo?.tabId) {
      executeEvent('receiveChunks', {
        tabId: appInfo.tabId,
        publishLocation: {
          name: registeredName,
          identifier,
          service,
        },
        chunksSubmitted: 0,
        totalChunks,
        processed: false,
        filename:
          file?.name || filename || title || `${service}-${identifier || ''}`,
      });
    }
    report({ stage: 'uploading', sentChunks: 0, totalChunks });
    const keyBytes = encryption?.key || null;
    const ivBytes = encryption?.iv || null;

    let bytesProcessed = 0;

    for (let index = 0; index < totalChunks; index++) {
      throwIfPublishAborted();
      const start = index * chunkSize;
      const end = Math.min(start + chunkSize, file.size);

      const rawChunkBlob = file.slice(start, end);

      let chunkToUpload;

      if (encryption == null) {
        // NO ENCRYPTION —
        chunkToUpload = rawChunkBlob;
      } else {
        //  ENCRYPTION ENABLED — AES-CTR encrypt this chunk
        const rawBytes = new Uint8Array(await rawChunkBlob.arrayBuffer());

        // BigInt division, not `>> 4`: a 32-bit shift wraps past 2 GiB and
        // would start the counter over.
        const blockOffset = BigInt(bytesProcessed) / 16n;

        const encryptedBytes = await encryptAesCtrChunkWithFallback(
          keyBytes,
          ivBytes,
          blockOffset,
          rawBytes
        );

        chunkToUpload = new Blob([encryptedBytes]);
        bytesProcessed += rawBytes.length;
      }

      // Upload the (encrypted or raw) chunk
      const formData = new FormData();
      formData.append('chunk', chunkToUpload, CHUNK_PART_NAME);
      formData.append('index', index);

      await uploadChunkWithRetry(
        node,
        chunkUrl,
        formData,
        index,
        3,
        reportRetry
      );
      throwIfPublishAborted();
      report({ stage: 'uploading', sentChunks: index + 1, totalChunks });

      if (appInfo?.tabId) {
        executeEvent('receiveChunks', {
          tabId: appInfo.tabId,
          publishLocation: { name: registeredName, identifier, service },
          chunksSubmitted: index + 1,
          totalChunks,
        });
      }
    }
    throwIfPublishAborted();
    report({ stage: 'processing' });
    return await finalizeChunkedUpload(
      node,
      uploadDataUrl,
      paramQueries,
      file.size
    );
  };

  const finalizeChunkedUpload = async (
    node,
    uploadDataUrl,
    paramQueries,
    size
  ) => {
    const chunkUrl = uploadDataUrl + `/chunk`;
    const partsKey = `${node}${chunkUrl}`;
    // What a longer upload that stopped left there is emptied, or the node
    // would join it on.
    for (
      let index = Math.ceil(size / QDN_PUBLISH_CHUNK_BYTES);
      index < (partsOnNode.get(partsKey) ?? 0);
      index++
    ) {
      const formData = new FormData();
      formData.append('chunk', new Blob([]), CHUNK_PART_NAME);
      formData.append('index', index);
      await uploadChunkWithRetry(
        node,
        chunkUrl,
        formData,
        index,
        3,
        reportRetry
      );
      throwIfPublishAborted();
    }
    return await finalizeParts(node, uploadDataUrl, paramQueries, partsKey);
  };

  const finalizeParts = async (node, uploadDataUrl, paramQueries, partsKey) => {
    const finalizeUrl = uploadDataUrl + `/finalize` + paramQueries;
    try {
      const unsigned = await requestFinalize(node, finalizeUrl);
      // Core has joined the parts and removed them. After an error it may not
      // have, so they stay noted: emptying a part too many does no harm.
      partsOnNode.delete(partsKey);
      return unsigned;
    } catch (error) {
      if (!(error instanceof NodeNoAnswerError)) throw error;
      // The node may still be putting the parts together, and deletes them
      // when it is done. Parts sent again meanwhile would go with them, and
      // leave a file without its beginning. So it is asked to finish once
      // more, and only starts over when it has nothing left of the upload.
      throw withSendAgain(error, async () => {
        if ((await nodeInUse()) !== node) return null;
        report({ stage: 'processing' });
        let transactionBytes;
        try {
          transactionBytes = await finalizeParts(
            node,
            uploadDataUrl,
            paramQueries,
            partsKey
          );
        } catch (again) {
          if (hasNothingToFinalize(again)) return null;
          throw again;
        }
        return await signAndSend(transactionBytes);
      });
    }
  };

  /** The unsigned transaction (Base58) of the parts the node has. */
  const requestFinalize = async (
    node: string,
    finalizeUrl: string
  ): Promise<string> => {
    const url = await endpointOnNode(node, finalizeUrl);
    const response = await fetchFromNode(url, {
      method: 'POST',
      headers: {},
    });
    if (!response?.ok) {
      const errorText = await refusalBody(response);
      const refusal = isCoreFailure(errorText)
        ? new NodeRefusalError(errorText, response.status)
        : nodeAnswerError(response.status, errorText);
      if (!isNodeApiKeyRequiredError(refusal)) {
        refusal.message = `Finalize failed: ${errorText}`;
      }
      throw refusal;
    }
    try {
      return await response.text();
    } catch (error) {
      throw noAnswerError(error);
    }
  };

  try {
    return await validate();
  } catch (error: any) {
    if (
      error instanceof PublishAbortedError ||
      error?.name === 'PublishAbortedError' ||
      // A17: keeps its code, so callers can tell a refusal from a failure.
      isNodeTxRefusal(error) ||
      // Kept as it is: GO's publish window offers node settings for it.
      isNodeApiKeyRequiredError(error) ||
      // Says that, and how, it can be tried again (tryAgain.ts).
      canTryAgainByItself(error)
    ) {
      throw error;
    }
    throw new Error(error?.message);
  }
};
