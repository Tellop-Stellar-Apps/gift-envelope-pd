/** What a person has written so far on an envelope, and the gift it makes. */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { KEPT_FOR_FEES, SET_ASIDE, giftProblem } from '../lib/stellar/gift.ts';
import type { Gift, GiftProblem } from '../lib/stellar/gift.ts';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { secondOf, tomorrow } from './gift-days.ts';
import { moneyWords } from './gift-words.ts';
import { problemWords } from './stellar-problems.ts';

export type Draft = {
  readonly to: string;
  readonly amount: string;
  readonly rightAway: boolean;
  /** `null` until a day is chosen: tomorrow then. */
  readonly day: string | null;
  readonly time: string;
  readonly days: string;
  readonly note: string;
};

export const EMPTY_DRAFT: Draft = { to: '', amount: '', rightAway: false, day: null, time: '09:00', days: '30', note: '' };

export type DraftField = 'to' | 'amount' | 'opens' | 'days' | 'note';
export type DraftProblem = { readonly field: DraftField; readonly words: string };

/** Whether anything was written: until then the page shows its example. */
export function isWritten(draft: Draft): boolean {
  return draft.to.trim() !== '' || draft.amount.trim() !== '' || draft.note.trim() !== '';
}

export function dayIn(draft: Draft, now: number): string {
  return draft.day ?? tomorrow(now);
}

/** The second the draft opens, `null` when its day and time do not make one. */
export function opensAtIn(draft: Draft, now: number): number | null {
  return draft.rightAway ? now : secondOf(dayIn(draft, now), draft.time);
}

export function daysIn(draft: Draft): number {
  return /^[0-9]{1,3}$/u.test(draft.days.trim()) ? Number(draft.days) : 0;
}

/** The keys are written out one by one, so that a check can find each of them. */
function wordsFor(problem: GiftProblem, locale: Locale): DraftProblem {
  switch (problem) {
    case 'address':
      return { field: 'to', words: problemWords('invalid-address', locale) };
    case 'self':
      return { field: 'to', words: t('gift.wrongSelf', locale) };
    case 'amount':
      return { field: 'amount', words: t('gift.wrongAmount', locale) };
    case 'past':
      return { field: 'opens', words: t('gift.wrongPast', locale) };
    case 'too-far':
      return { field: 'opens', words: t('gift.wrongFar', locale) };
    case 'days':
      return { field: 'days', words: t('gift.wrongDays', locale) };
    case 'note':
      return { field: 'note', words: t('gift.wrongNote', locale) };
  }
}

/** What every wallet must keep for itself. */
const WALLET_KEEPS = STROOPS_PER_UNIT;

/**
 * The gift `draft` makes for `wallet` at the second `now`, or the first thing
 * to put right, from top to bottom. `waiting` counts the envelopes of this
 * wallet that already wait: the network holds something back for each.
 */
export function readDraft(
  draft: Draft,
  wallet: { readonly address: string; readonly testMoney: bigint; readonly waiting: number },
  now: number,
  locale: Locale,
): { readonly ok: true; readonly gift: Gift } | ({ readonly ok: false } & DraftProblem) {
  const amount = readAmount(draft.amount, locale);
  const opensAt = opensAtIn(draft, now);
  const gift: Gift = {
    from: wallet.address,
    to: draft.to.trim(),
    stroops: amount.ok ? amount.stroops : STROOPS_PER_UNIT,
    opensAt: draft.rightAway ? null : (opensAt ?? now),
    days: daysIn(draft),
    note: draft.note.trim(),
  };
  const problem = giftProblem(gift, now);
  if (problem === 'address' || problem === 'self') return { ok: false, ...wordsFor(problem, locale) };
  if (!amount.ok) return { ok: false, field: 'amount', words: amountProblemWords(amount.problem, locale) };
  if (opensAt === null) return { ok: false, field: 'opens', words: draft.time === '' ? t('gift.wrongNoTime', locale) : t('gift.wrongSkippedTime', locale) };
  if (problem !== null) return { ok: false, ...wordsFor(problem, locale) };
  const needs = gift.stroops + SET_ASIDE * BigInt(wallet.waiting + 1) + WALLET_KEEPS + KEPT_FOR_FEES;
  if (wallet.testMoney < needs) return { ok: false, field: 'amount', words: t('gift.wrongMoney', locale, { amount: moneyWords(needs, locale) }) };
  return { ok: true, gift };
}
