import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
} from 'react';
import ShortUniqueId from 'short-unique-id';
import { useTranslation } from 'react-i18next';
import { isReactionQueueItem } from '../components/Chat/optimisticReactions';
import { executeEvent } from '../utils/events';
import {
  describeSendError,
  recordSendFailure,
  recordSendRecovered,
  recordSendTiming,
} from './sendFailureLog';
import { holdStoredFiles, requireStoredFiles } from './storedFiles';

const MessageQueueContext = createContext(null);
const uid = new ShortUniqueId({ length: 8 });

export const useMessageQueue = () => useContext(MessageQueueContext);

export const MessageQueueProvider = ({ children }) => {
  const { t } = useTranslation(['core', 'group']);
  // The queue outlives a render, and the language can change meanwhile.
  const tRef = useRef(t);
  tRef.current = t;
  const messageQueueRef = useRef([]);
  const [queueChats, setQueueChats] = useState({}); // Stores chats and status for display
  const maxRetries = 2;
  // Given-up sends that can still be sent again, by identifier, in the order
  // they were queued. Only rows added with `canResend` are kept here.
  const failedSendsRef = useRef(new Map());

  const clearStatesMessageQueueProvider = useCallback(() => {
    setQueueChats({});
    [...messageQueueRef.current, ...failedSendsRef.current.values()].forEach(
      (item) => item.releaseFiles()
    );
    messageQueueRef.current = [];
    failedSendsRef.current.clear();
  }, []);

  // Promise-based lock to prevent concurrent executions
  const processingPromiseRef = useRef(Promise.resolve());

  // Function to add a message to the queue
  const addToQueue = useCallback(
    (sendMessageFunc, messageObj, type, groupDirectId) => {
      const tempId = uid.rnd();
      const chatData = {
        ...messageObj,
        type,
        groupDirectId,
        signature: uid.rnd(),
        identifier: tempId,
        retries: 0, // Retry count for display purposes
        status: 'pending', // Initial status is 'pending'
      };

      // Add chat data to queueChats for status tracking
      setQueueChats((prev) => ({
        ...prev,
        [groupDirectId]: [...(prev[groupDirectId] || []), chatData],
      }));

      // Add the message to the global messageQueueRef
      messageQueueRef.current.push({
        func: sendMessageFunc,
        identifier: tempId,
        groupDirectId,
        specialId: messageObj?.message?.specialId,
        isEdit:
          Boolean(messageObj?.chatReference) &&
          !isReactionQueueItem({ type }) &&
          messageObj?.message?.type !== 'reaction',
        canResend: messageObj?.canResend === true,
        splitId: messageObj?.splitId,
        // The photos and files it carries wait as long as the message does.
        storedFiles: messageObj?.storedFiles || [],
        releaseFiles: holdStoredFiles(messageObj?.storedFiles || []),
        attempts: 0,
        // Diagnostics only (Copy diagnostics > Recent send failures).
        attemptLog: [],
        firstAttemptAt: 0,
      });

      // Start processing the queue
      processQueue([], groupDirectId);
    },
    []
  );

  // Function to process the message queue
  const processQueue = useCallback((newMessages = [], groupDirectId) => {
    processingPromiseRef.current = processingPromiseRef.current
      .then(() => processQueueInternal(newMessages, groupDirectId))
      .catch((err) => console.error('Error in processQueue:', err));
  }, []);

  /**
   * Change the display row for a message that is still being sent.
   *
   * The row can be gone by the time the send finishes: the chat was left, the
   * queue was cleared, or a poll already matched the confirmed message. That
   * is normal, so a missing row is left alone rather than written through.
   */
  const patchQueuedChat = useCallback((groupDirectId, identifier, patch) => {
    setQueueChats((prev) => {
      const chats = prev[groupDirectId];
      if (!chats) return prev;
      const index = chats.findIndex((item) => item.identifier === identifier);
      if (index === -1) return prev;
      const updated = chats.slice();
      updated[index] = { ...updated[index], ...patch };
      return { ...prev, [groupDirectId]: updated };
    });
  }, []);

  const dropQueuedChat = useCallback((groupDirectId, identifier) => {
    setQueueChats((prev) => {
      const chats = prev[groupDirectId];
      if (!chats) return prev;
      const kept = chats.filter((item) => item.identifier !== identifier);
      const updated = { ...prev, [groupDirectId]: kept };
      if (kept.length === 0) delete updated[groupDirectId];
      return updated;
    });
  }, []);

  // Internal function to handle queue processing
  const processQueueInternal = async (newMessages, groupDirectId) => {
    // Remove any messages from the queue that match the specialId from newMessages

    // If the queue is empty, no need to process
    if (messageQueueRef.current.length === 0) return;

    // Process messages sequentially
    while (messageQueueRef.current.length > 0) {
      const currentMessage = messageQueueRef.current[0]; // Get the first message in the queue
      const { groupDirectId, identifier } = currentMessage;
      currentMessage.attempts = (currentMessage.attempts || 0) + 1;
      const attemptStartedAt = Date.now();
      if (!currentMessage.firstAttemptAt) {
        currentMessage.firstAttemptAt = attemptStartedAt;
      }
      const attemptLog = (currentMessage.attemptLog ||= []);

      // Update the chat status to 'sending'
      patchQueuedChat(groupDirectId, identifier, {
        status: 'sending',
        retries: Math.max(0, currentMessage.attempts - 1),
      });

      try {
        if (currentMessage.resent) {
          await requireStoredFiles(currentMessage.storedFiles);
        }

        // Execute the function stored in the messageQueueRef

        const result = await currentMessage.func();

        // Diagnostics bookkeeping. It must never throw into this try: the
        // send already went through, and the catch below would retry it.
        try {
          const finishedAt = Date.now();
          recordSendTiming(finishedAt - currentMessage.firstAttemptAt);
          if (attemptLog.length > 0) {
            attemptLog.push({
              ms: finishedAt - attemptStartedAt,
              error: null,
              ...(result?.duplicate === true ? { duplicate: true } : {}),
            });
            recordSendRecovered(
              groupDirectId,
              currentMessage.attempts,
              attemptLog
            );
          }
        } catch {
          // ignore
        }

        if (result?.clearQueueOnSuccess) {
          setQueueChats((prev) => {
            const updatedChats = { ...prev };
            const chats = updatedChats[groupDirectId];
            if (!chats) return updatedChats;
            updatedChats[groupDirectId] = chats.filter((chat) => {
              return (
                chat.identifier !== identifier &&
                chat?.message?.specialId !== currentMessage.specialId
              );
            });
            if (updatedChats[groupDirectId].length === 0) {
              delete updatedChats[groupDirectId];
            }
            return updatedChats;
          });
        }

        // Remove the message from the queue after successful sending
        messageQueueRef.current.shift();
        currentMessage.releaseFiles();
      } catch (error) {
        console.error('Message sending failed', error);

        const attempts = currentMessage.attempts || 1;
        // Carry the reason with the row: "failed to send" alone gives a phone
        // user (and a screenshot) nothing to act on.
        const sendError = describeSendError(error);
        attemptLog.push({
          ms: Date.now() - attemptStartedAt,
          error: sendError,
        });
        if (attempts <= maxRetries) {
          patchQueuedChat(groupDirectId, identifier, {
            retries: attempts,
            status: 'failed',
            sendError,
          });
          // Avoid a tight retry loop that can publish the same chat reply
          // multiple times when the first attempt partially succeeds.
          await new Promise((resolve) => setTimeout(resolve, 750));
          continue;
        }

        recordSendFailure(groupDirectId, attempts, error, attemptLog);
        if (currentMessage.isEdit) {
          // The message itself is fine and shows as it was, not as one that
          // is still being changed. Not after a logout, as below.
          dropQueuedChat(groupDirectId, identifier);
          if (messageQueueRef.current[0] === currentMessage) {
            executeEvent('openGlobalSnackBar', {
              message: tRef.current('group:message_item.edit_not_sent'),
              type: 'error',
            });
          }
        } else {
          patchQueuedChat(groupDirectId, identifier, {
            retries: attempts,
            status: 'failed-permanent',
            sendError,
          });
        }
        // Not after a logout, which has emptied the queue.
        if (
          currentMessage.canResend &&
          messageQueueRef.current[0] === currentMessage
        ) {
          failedSendsRef.current.set(identifier, currentMessage);
        } else {
          currentMessage.releaseFiles();
        }
        messageQueueRef.current.shift();
      }
    }
  };

  // Method to process with new messages and groupDirectId
  const processWithNewMessages = useCallback((newMessages, groupDirectId) => {
    let updatedNewMessages = newMessages;
    if (newMessages.length > 0) {
      // One given up on went out after all: nothing to send again.
      failedSendsRef.current.forEach((item, identifier) => {
        if (
          item.groupDirectId === groupDirectId &&
          item.specialId &&
          newMessages.some((msg) => msg?.specialId === item.specialId)
        ) {
          failedSendsRef.current.delete(identifier);
          item.releaseFiles();
        }
      });
      // Remove corresponding entries in queueChats for the provided groupDirectId
      setQueueChats((prev) => {
        const updatedChats = { ...prev };
        if (updatedChats[groupDirectId]) {
          updatedNewMessages = newMessages?.map((msg) => {
            const findTempMsg = updatedChats[groupDirectId]?.find(
              (msg2) => msg2?.message?.specialId === msg?.specialId
            );
            if (findTempMsg) {
              return {
                ...msg,
                tempSignature: findTempMsg?.signature,
              };
            }
            return msg;
          });

          updatedChats[groupDirectId] = updatedChats[groupDirectId].filter(
            (chat) => {
              return !newMessages.some(
                (newMsg) => newMsg?.specialId === chat?.message?.specialId
              );
            }
          );

          // Remove messages with status 'failed-permanent', except those the
          // sender can send again or remove: their text is nowhere else.
          updatedChats[groupDirectId] = updatedChats[groupDirectId].filter(
            (chat) => {
              return (
                chat?.status !== 'failed-permanent' || chat?.canResend === true
              );
            }
          );

          // If no more chats for this group, delete the groupDirectId entry
          if (updatedChats[groupDirectId].length === 0) {
            delete updatedChats[groupDirectId];
          }
        }
        return updatedChats;
      });
    }
    // Do not wipe the whole group queue on a timer. That raced with in-flight
    // or unmatched optimistic rows and made reply/link sends vanish on the
    // sender (especially mobile) while Hub still showed the confirmed thread.

    return updatedNewMessages;
  }, []);

  /**
   * The given-up sends that belong with this one: the unsent parts of one
   * split text read as one message and only go out in order.
   */
  const failedSendsWith = (failed) =>
    [...failedSendsRef.current.values()].filter(
      (item) =>
        item === failed || (failed.splitId && item.splitId === failed.splitId)
    );

  /** Queues a given-up message again, with whatever it was sent with. */
  const retryMessage = useCallback((identifier) => {
    const failed = failedSendsRef.current.get(identifier);
    if (!failed) return;
    failedSendsWith(failed).forEach((item) => {
      failedSendsRef.current.delete(item.identifier);
      patchQueuedChat(item.groupDirectId, item.identifier, {
        retries: 0,
        status: 'pending',
        sendError: undefined,
      });
      messageQueueRef.current.push({
        ...item,
        resent: true,
        attempts: 0,
        attemptLog: [],
        firstAttemptAt: 0,
      });
    });
    processQueue([], failed.groupDirectId);
  }, []);

  /** Drops a given-up message, and the parts after it that need it. */
  const removeMessage = useCallback((identifier) => {
    const failed = failedSendsRef.current.get(identifier);
    if (!failed) return;
    const parts = failedSendsWith(failed);
    const removed = new Set(
      parts.slice(parts.indexOf(failed)).map((item) => item.identifier)
    );
    removed.forEach((id) => {
      failedSendsRef.current.get(id)?.releaseFiles();
      failedSendsRef.current.delete(id);
    });
    setQueueChats((prev) => {
      const chats = (prev[failed.groupDirectId] || []).filter(
        (chat) => !removed.has(chat.identifier)
      );
      const updatedChats = { ...prev, [failed.groupDirectId]: chats };
      if (chats.length === 0) delete updatedChats[failed.groupDirectId];
      return updatedChats;
    });
  }, []);

  return (
    <MessageQueueContext.Provider
      value={{
        addToQueue,
        queueChats,
        clearStatesMessageQueueProvider,
        processWithNewMessages,
        retryMessage,
        removeMessage,
      }}
    >
      {children}
    </MessageQueueContext.Provider>
  );
};
