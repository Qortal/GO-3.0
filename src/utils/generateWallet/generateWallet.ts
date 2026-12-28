// @ts-nocheck

import { crypto, walletVersion } from '../../constants/decryptWallet';
import { doInitWorkers, kdf } from '../../encryption/kdf';
import PhraseWallet from './phrase-wallet';
import * as WORDLISTS from './wordlists';
import FileSaver from 'file-saver';
import { mimeToExtensionMap } from '../memeTypes';
import { isCapacitor } from '../platform';
import {
  saveTextToMobileDocuments,
  saveBlobToMobileDocuments,
  buildQortalBackupFileName,
  describeMobileSave,
} from '../mobileFileSave';

export function generateRandomSentence(
  template = 'adverb verb noun adjective noun adverb verb noun adjective noun adjective verbed adjective noun',
  maxWordLength = 0,
  capitalize = true
) {
  const partsOfSpeechMap = {
    noun: 'nouns',
    adverb: 'adverbs',
    adv: 'adverbs',
    verb: 'verbs',
    interjection: 'interjections',
    adjective: 'adjectives',
    adj: 'adjectives',
    verbed: 'verbed',
  };

  const _wordlists = WORDLISTS;

  function _RNG(entropy) {
    if (entropy > 1074) {
      throw new Error('Javascript can not handle that much entropy!');
    }
    let randNum = 0;
    const crypto = window.crypto || window.msCrypto;

    if (crypto) {
      const entropy256 = Math.ceil(entropy / 8);
      const buffer = new Uint8Array(entropy256);
      crypto.getRandomValues(buffer);
      randNum =
        buffer.reduce((num, value) => num * 256 + value, 0) /
        Math.pow(256, entropy256);
    } else {
      console.warn('Secure RNG not found. Using Math.random');
      randNum = Math.random();
    }
    return randNum;
  }

  function _capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function getWord(partOfSpeech) {
    let words = _wordlists[partsOfSpeechMap[partOfSpeech]];
    if (maxWordLength) {
      words = words.filter((word) => word.length <= maxWordLength);
    }
    const requiredEntropy = Math.log(words.length) / Math.log(2);
    const index = Math.floor(_RNG(requiredEntropy) * words.length);
    return words[index];
  }

  function parse(template) {
    return template
      .split(/\s+/)
      .map((token) => {
        const match = token.match(/^(\w+)(.*)$/);
        if (!match) return token; // No match, return original token

        const [, partOfSpeech, rest] = match;
        if (partsOfSpeechMap[partOfSpeech]) {
          let word = getWord(partOfSpeech);
          if (
            capitalize &&
            token === token[0].toUpperCase() + token.slice(1).toLowerCase()
          ) {
            word = _capitalize(word);
          }
          return word + rest;
        }

        return token;
      })
      .join(' ');
  }

  return parse(template);
}

export const createAccount = async (generatedSeedPhrase) => {
  if (!generatedSeedPhrase) throw new Error('No generated seed-phrase');
  const threads = doInitWorkers(crypto.kdfThreads);

  const seed = await kdf(generatedSeedPhrase, void 0, threads, 'create');
  const wallet = new PhraseWallet(seed, walletVersion);
  return wallet;
};

const hasExtension = (filename) => {
  return filename.includes('.') && filename.split('.').pop().length > 0;
};

export const saveFileToDisk = async (data, qortAddress) => {
  const dataString = JSON.stringify(data);
  const fileName = buildQortalBackupFileName(qortAddress);

  // Capacitor Android/iOS: write to user-visible Documents/Qortal Go/
  if (isCapacitor()) {
    await saveTextToMobileDocuments(fileName, dataString);
    return true;
  }

  // Electron: native save dialog then write file via IPC
  if (typeof window !== 'undefined' && window.electron?.startStreamSave) {
    const saveResult = await window.electron.startStreamSave({
      filename: fileName,
      mimeType: 'application/json',
    });
    if (saveResult?.canceled || !saveResult?.filePath) return false;
    const encoder = new TextEncoder();
    const chunk = encoder.encode(dataString);
    await window.electron.writeChunk(saveResult.filePath, chunk, false);
    return true;
  }

  // Web: File System Access API for a real file picker when supported
  if (
    typeof window !== 'undefined' &&
    'showSaveFilePicker' in window
  ) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'JSON',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(dataString);
      await writable.close();
      return true;
    } catch (err) {
      if (err?.name === 'AbortError') return false; // User canceled
      // Fall through to FileSaver fallback on other errors
    }
  }

  // Fallback: classic download (no guaranteed file picker)
  const blob = new Blob([dataString], { type: 'application/json' });
  await FileSaver.saveAs(blob, fileName);
  return true;
};

export const saveFileToDiskGeneric = async (blob, filename) => {
  const timestamp = new Date().toISOString().replace(/:/g, '-'); // Safe timestamp for filenames

  const fileExtension = mimeToExtensionMap[blob.type];
  let fileName = filename || 'qortal_file_' + timestamp + '.' + fileExtension;
  fileName = hasExtension(fileName) ? fileName : fileName + '.' + fileExtension;

  if (isCapacitor()) {
    return await saveBlobToMobileDocuments(fileName, blob);
  }

  await FileSaver.saveAs(blob, fileName);
  return undefined;
};

const fileStamp = (now) => {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_` +
    `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  );
};

/** On the phone, returns the folder and name the phrase was saved under. */
export const saveSeedPhraseToDisk = async (data) => {
  if (isCapacitor()) {
    // A save on the phone replaces a file of the same name, which may hold
    // another account's phrase: every export gets a name of its own.
    const fileName = `qortal_seedphrase_${fileStamp(new Date())}.txt`;
    const saved = await saveTextToMobileDocuments(fileName, data);
    return describeMobileSave(saved, fileName);
  }

  const blob = new Blob([data], { type: 'text/plain;charset=utf-8' });
  await FileSaver.saveAs(blob, 'qortal_seedphrase.txt');
  return undefined;
};
