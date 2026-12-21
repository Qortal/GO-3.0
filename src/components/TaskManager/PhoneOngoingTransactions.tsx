import { TaskManager } from './TaskManager';
import { useSentTransactions } from './useSentTransactions';

/**
 * GO: the ongoing transactions for the phone shell, which has no nav bar to
 * hold them: every transaction the node takes goes on the task list, and one
 * TaskManager follows them to their blocks. It has no button: the account
 * panel's tile opens its window, and the ring around the account avatar
 * shows the state. Mounted once by App, outside the top bar, so it keeps
 * running while the bar is away (the full-screen composer) and in every
 * section.
 */
export function PhoneOngoingTransactions({
  getUserInfo,
}: {
  getUserInfo: (useTimer?: boolean) => Promise<void>;
}) {
  useSentTransactions();
  return <TaskManager explorer={false} getUserInfo={getUserInfo} hideTrigger />;
}
