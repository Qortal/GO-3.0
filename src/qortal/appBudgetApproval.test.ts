import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askUnlessBudgeted,
  RESOURCE_STATUS_TIMEOUT_MS,
  resourcesOnNode,
  type BudgetedAsk,
  type ResourcesOnNode,
} from './appBudgetApproval';
import {
  budgetResourceKey,
  refillAppBudget,
  resetAppBudgetsForTests,
  takeFromAppBudget,
  type BudgetApp,
} from './appBudgets';

// GO: a request that waited behind another one in the approval dialog is
// checked again when its turn comes (qortal/permissionTurnChecks.ts). The
// check may read the node; it must never hold the queue for long, and never
// take from the budget for a request that already has its answer.

const ACCOUNT = 'QBudgetAccountAAAAAAAAAAAAAAAAAAAA';
const APP: BudgetApp = { service: 'APP', name: 'Opened-App' };
const APP_INFO = { name: 'Opened-App', service: 'APP', tabId: 4 };
const FEE = '0.01000000';
const FEE_ATOMIC = BigInt(1000000);
const QORT = BigInt(100000000);
const DAY = 24 * 60 * 60 * 1000;
const RESOURCE = { service: 'BLOG_POST', name: 'Publisher', identifier: 'p-1' };
const RESOURCE_KEY = budgetResourceKey('BLOG_POST', 'Publisher', 'p-1');

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const giveBudget = (amount: bigint) =>
  expect(
    refillAppBudget(ACCOUNT, APP, {
      amount,
      expiresAt: Date.now() + 30 * DAY,
      limits: 'none',
    })
  ).toBe(true);

/** Uses the budget's last fee up, so the next publish asks. */
const useUp = () => {
  const decision = takeFromAppBudget({
    address: ACCOUNT,
    app: APP,
    kind: 'vote',
    count: 1,
    fee: FEE_ATOMIC,
  });
  if (decision.kind !== 'take') throw new Error(decision.kind);
  decision.ticket.done({ poll: 'Poll-1' });
  decision.ticket.release();
};

/** Whether the budget would pay for the resource now: nothing holds it. */
const budgetTakesResource = () => {
  const decision = takeFromAppBudget({
    address: ACCOUNT,
    app: APP,
    kind: 'publish',
    count: 1,
    fee: FEE_ATOMIC,
    resources: [RESOURCE_KEY],
  });
  if (decision.kind === 'take') decision.ticket.release();
  return decision.kind;
};

type TurnCheck = (signal?: AbortSignal) => Promise<boolean>;

/**
 * A publish of RESOURCE through askUnlessBudgeted. The node says it is new
 * the first time; the reads after that wait for `nextRead`.
 */
function publishThatAsks() {
  const window = deferred<unknown>();
  const nextRead = deferred<ResourcesOnNode>();
  const reads: (AbortSignal | undefined)[] = [];
  let check: TurnCheck | undefined;
  let asked = false;
  const request: BudgetedAsk = {
    appInfo: APP_INFO,
    kind: 'publish',
    fee: FEE,
    resources: [RESOURCE],
    payload: { text1: 'Publish?' },
    ask: (_payload, isAlreadyAllowed) => {
      asked = true;
      check = isAlreadyAllowed;
      return window.promise;
    },
    resourcesOnNode: async (_resources, signal) => {
      reads.push(signal);
      return reads.length === 1 ? 'new' : nextRead.promise;
    },
  };
  const result = askUnlessBudgeted(request);
  return {
    result,
    window,
    nextRead,
    reads,
    asked: () => asked,
    check: () => check,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  resetAppBudgetsForTests();
  (window as any).__qortalCurrentAddress = ACCOUNT;
});

afterEach(() => {
  delete (window as any).__qortalCurrentAddress;
  vi.useRealTimers();
});

describe("a request's turn check and its answer", () => {
  it('takes nothing for a request answered while its check reads the node', async () => {
    giveBudget(FEE_ATOMIC);
    useUp();
    const publish = publishThatAsks();
    await vi.waitFor(() => expect(publish.asked()).toBe(true));
    // Topped up meanwhile: the budget could pay for it when its turn comes.
    giveBudget(QORT);
    const checking = publish.check()();
    await vi.waitFor(() => expect(publish.reads).toHaveLength(2));

    // Its minute ran out while the node was being asked.
    publish.window.resolve(false);
    await expect(publish.result).resolves.toMatchObject({
      accepted: false,
      ticket: null,
    });
    publish.nextRead.resolve('new');
    await expect(checking).resolves.toBe(false);
    // Nothing holds the fee or the resource: a retry is paid for.
    expect(budgetTakesResource()).toBe('take');
  });

  it('gives back what its check took when the request is answered without it', async () => {
    giveBudget(FEE_ATOMIC);
    useUp();
    const publish = publishThatAsks();
    await vi.waitFor(() => expect(publish.asked()).toBe(true));
    giveBudget(QORT);
    publish.nextRead.resolve('new');
    // The check took it, but every request was declined before the answer.
    await expect(publish.check()()).resolves.toBe(true);
    publish.window.resolve({ accepted: false });
    await expect(publish.result).resolves.toMatchObject({
      accepted: false,
      ticket: null,
    });
    expect(budgetTakesResource()).toBe('take');
  });

  it('stops reading the node and takes nothing once the queue stops waiting', async () => {
    giveBudget(FEE_ATOMIC);
    useUp();
    const publish = publishThatAsks();
    await vi.waitFor(() => expect(publish.asked()).toBe(true));
    giveBudget(QORT);
    const stop = new AbortController();
    const checking = publish.check()(stop.signal);
    await vi.waitFor(() => expect(publish.reads).toHaveLength(2));
    expect(publish.reads[1]).toBe(stop.signal);

    stop.abort();
    publish.nextRead.resolve('new');
    await expect(checking).resolves.toBe(false);
    expect(budgetTakesResource()).toBe('take');
    publish.window.resolve(false);
    await publish.result;
  });

  it('has no check when no budget could pay for it', async () => {
    const publish = publishThatAsks();
    await vi.waitFor(() => expect(publish.asked()).toBe(true));
    // The dialog then shows it in turn without taking anything off screen.
    expect(publish.check()).toBeUndefined();
    publish.window.resolve(false);
    await publish.result;
  });
});

describe('what the node says about a publish', () => {
  const endpoint = async (path: string) => `http://127.0.0.1:12391${path}`;

  it("counts a node that doesn't answer in time as one that couldn't say", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    // Takes the connection and never answers, whatever the signal says.
    const fetchFn = vi.fn((_url: string, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal);
      return new Promise<Response>(() => {});
    });
    let found: ResourcesOnNode | null = null;
    void resourcesOnNode([RESOURCE], endpoint, fetchFn as never).then(
      (answer) => {
        found = answer;
      }
    );
    await vi.advanceTimersByTimeAsync(RESOURCE_STATUS_TIMEOUT_MS - 1);
    expect(found).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(found).toBe('unknown');
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
  });

  it('stops when the caller stops waiting', async () => {
    const stop = new AbortController();
    const fetchFn = vi.fn(() => new Promise<Response>(() => {}));
    const found = resourcesOnNode(
      [RESOURCE],
      endpoint,
      fetchFn as never,
      stop.signal
    );
    stop.abort();
    await expect(found).resolves.toBe('unknown');
  });

  it('still says when every resource is new', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ status: 'NOT_PUBLISHED' }), {
          status: 200,
        })
    );
    await expect(
      resourcesOnNode([RESOURCE], endpoint, fetchFn as never)
    ).resolves.toBe('new');
  });
});
