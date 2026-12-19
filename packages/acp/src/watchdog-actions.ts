import { NUDGE_STOP_AFTER_MS } from '@acc/core';
import { answeredSince, claimNudge, claimStop, finishNudge, listActionableAlerts, recordStop, type AccDatabase, type ActionableAlert } from '@acc/db';
import type { HostState } from './host.js';
import type { AcpManager } from './manager.js';

/*
 * Watchdog actions (design section 7.4). The watchdog in @acc/db flags sessions; this file acts on the flagged ones that this
 * process hosts, when the person switched actions on for the workspace:
 *
 * - a nudge: one message per alert, worded per detector, sent through the same conversation path as `send_to_session`;
 * - a stop: only with `nudge-then-stop`, and only when a nudge got no finished turn within five minutes.
 *
 * A session another process hosts, a Cursor chat or a Claude Code terminal is never touched: `find` returns nothing for it.
 * Messages are built from counts, never from text of the session.
 */

const DEAD: HostState[] = ['stopped', 'error'];

/** What the actions need from one hosted session. Narrow on purpose, so tests do not start an agent. */
export interface WatchdogTarget {
  /** True while a turn is in progress. */
  working: boolean;
  /** Ask the agent to end the turn in progress. */
  cancel(): Promise<void>;
  /** Send a message as the next turn. */
  send(text: string, readOnly: boolean): Promise<void>;
  /** Stop the session. False when it was not running. */
  stop(reason: string): Promise<boolean>;
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);

type Wording = (evidence: Record<string, unknown>) => string;

/** One message per detector that an agent can act on. A detector without an entry (waiting on a person, waiting on a child) gets no action. */
const NUDGES: Record<string, Wording> = {
  'stuck.open-turn': () =>
    'This turn has had no activity for a while. Stop, say what you are waiting on, then continue with a different step or ask the person for help.',
  'loop.same-failure': (evidence) =>
    `The same tool call has failed ${count(evidence.count) || 'several'} times in a row. Stop, explain what is failing, and try a different approach or ask the person.`,
  'loop.guard-block': () =>
    'ACC blocked a tool call you kept repeating after it failed. Stop, explain what is failing, and try a different approach or ask the person.',
  'loop.edit-churn': (evidence) =>
    `You edited the same file ${count(evidence.count) || 'many'} times and the changes cancel out. Stop, say what you are trying to achieve, and pick one approach.`,
  'loop.tool-storm': (evidence) =>
    `This turn has made ${count(evidence.count) || 'very many'} tool calls. Stop, summarize what is done and what is left, then continue with the next step only.`,
  'drift.locked-edit': () => 'You tried to edit a locked file. Do not edit it. Say which change you need and ask the person.',
  'drift.outside-scope': () =>
    'A change was made outside the scope of this session (a read-only role, or outside its worktree). Make no more changes there, and report what you need.',
  'drift.compaction': () => 'The context of this session is nearly full. Summarize what is done and what is left, then continue with one small step.',
  'drift.over-budget': () => 'This session passed its budget. Stop, summarize what is done and what is left, and wait for the person.',
};

/** The nudge for an alert, or null when its detector gets none or it only informs (`info`). */
export function nudgeText(alert: Pick<ActionableAlert, 'reason' | 'severity' | 'evidence'>): string | null {
  if (alert.severity === 'info') return null;
  return NUDGES[alert.reason]?.(alert.evidence) ?? null;
}

export interface WatchdogActionsOptions {
  db: AccDatabase;
  /** The hosted session with this id, or undefined when this process does not run it (or it is over). */
  find: (sessionId: string) => WatchdogTarget | undefined;
  now?: () => number;
  /** How long a nudge may go unanswered before `nudge-then-stop` stops the session. Default 5 minutes. */
  stopAfterMs?: number;
  /** How long a cancelled turn may take to end before the nudge is given up. Default 10 s. */
  settleMs?: number;
  pollMs?: number;
  /** Receives the message of an error. Never receives text of a session. */
  onError?: (message: string) => void;
}

export interface WatchdogTick {
  /** Nudges and stops started in this pass. */
  acted: number;
  /** Settles when every action of the pass finished. */
  done: Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class WatchdogActions {
  private readonly now: () => number;
  private readonly stopAfterMs: number;
  private readonly settleMs: number;
  private readonly pollMs: number;

  constructor(private readonly options: WatchdogActionsOptions) {
    this.now = options.now ?? Date.now;
    this.stopAfterMs = options.stopAfterMs ?? NUDGE_STOP_AFTER_MS;
    this.settleMs = options.settleMs ?? 10_000;
    this.pollMs = options.pollMs ?? 100;
  }

  /**
   * One pass over the open alerts. The decisions and their claims in the database are synchronous, so a second pass that starts
   * while a message is still on its way finds the alert already claimed and does nothing. A session gets at most one action per
   * pass, and no second nudge while an earlier one is waiting for its answer.
   */
  tick(now = this.now()): WatchdogTick {
    const { db } = this.options;
    const tasks: Promise<void>[] = [];
    const touched = new Set<string>();
    for (const alert of listActionableAlerts(db)) {
      if (touched.has(alert.sessionId)) continue;
      const target = this.options.find(alert.sessionId);
      if (!target) continue;
      if (alert.nudgedAt === null) {
        const text = nudgeText(alert);
        if (!text) continue;
        if (alert.sessionNudgedAt && now - Date.parse(alert.sessionNudgedAt) < this.stopAfterMs) continue;
        const row = claimNudge(db, alert, now);
        if (!row) continue;
        touched.add(alert.sessionId);
        tasks.push(this.run(() => this.nudge(row, target, text)));
      } else if (
        alert.mode === 'nudge-then-stop' &&
        now - Date.parse(alert.nudgedAt) >= this.stopAfterMs &&
        !answeredSince(db, alert.sessionId, alert.nudgedAt)
      ) {
        if (!claimStop(db, alert.id, now)) continue;
        touched.add(alert.sessionId);
        tasks.push(this.run(() => this.stop(alert, target)));
      }
    }
    return { acted: tasks.length, done: Promise.all(tasks).then(() => undefined) };
  }

  private run(action: () => Promise<void>): Promise<void> {
    return action().catch((error: unknown) => this.options.onError?.('watchdog action: ' + (error instanceof Error ? error.message : String(error))));
  }

  private async nudge(row: string, target: WatchdogTarget, text: string): Promise<void> {
    let failure: string | undefined;
    try {
      // A message cannot join a turn in progress: a looping or stuck turn is ended first, and the nudge becomes the next turn.
      if (target.working) {
        await target.cancel();
        for (let waited = 0; target.working && waited < this.settleMs; waited += this.pollMs) await sleep(this.pollMs);
      }
      if (target.working) failure = 'busy';
      else await target.send(text, false);
    } catch {
      failure = 'rejected';
    }
    finishNudge(this.options.db, row, failure);
  }

  private async stop(alert: ActionableAlert, target: WatchdogTarget): Promise<void> {
    let failure: string | undefined;
    try {
      if (!(await target.stop('watchdog'))) failure = 'not-hosted';
    } catch {
      failure = 'rejected';
    }
    recordStop(this.options.db, alert, failure, this.now());
  }
}

/** The sessions of an `AcpManager` as watchdog targets. */
export function managerTargets(manager: AcpManager): (sessionId: string) => WatchdogTarget | undefined {
  return (sessionId) => {
    const host = manager.get(sessionId);
    const conversation = manager.conversation(sessionId);
    if (!host || !conversation || DEAD.includes(host.status)) return undefined;
    return {
      get working() {
        return host.working;
      },
      cancel: () => host.cancel(),
      send: async (text, readOnly) => {
        // Same rule as `send_to_session`: a read-only session that may run listed commands is not sent as a read-only turn.
        await conversation.send({ text, readOnly: readOnly || (host.readonlySession && !host.verifiesCommands) });
      },
      stop: (reason) => manager.stop(sessionId, reason),
    };
  };
}

/** Actions for the sessions this process hosts. */
export function createWatchdogActions(options: Omit<WatchdogActionsOptions, 'find'> & { manager: AcpManager }): WatchdogActions {
  const { manager, ...rest } = options;
  return new WatchdogActions({ ...rest, find: managerTargets(manager) });
}
