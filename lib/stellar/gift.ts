/**
 * Gift envelopes: test XLM that waits on the network for one person, with two
 * dates and no contract. Stellar has this built in (a "claimable balance"), so
 * the network itself keeps the money and the dates.
 *
 * An envelope names two wallets, each with a rule about time:
 *
 *     the receiver   not before `opensAt`, and before `backAt`
 *     the giver      not before `backAt`
 *
 * "Before" is strict on the network. So nobody can take the money before
 * `opensAt`, and from then on exactly one of the two can at every second.
 *
 * Everything in an envelope is public: the amount, both wallets and the note.
 */

import { Asset, Claimant, Memo, Operation } from '@stellar/stellar-sdk';

import { changeAccount } from './change.ts';
import type { ChangeEnd, OnStage } from './change.ts';
import type { ResultCodes } from './horizon.ts';
import { isRecord, joinUrl, requestJson } from './http.ts';
import { STROOPS_PER_UNIT, formatTestMoney, isAccountAddress, resolveEndpoints, toStroops } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

const DAY = 86_400;

/** What an envelope may hold and how long it may wait. */
export const GIFT_LIMITS = Object.freeze({ leastStroops: STROOPS_PER_UNIT, mostDaysAhead: 365, leastDays: 1, mostDays: 90, noteBytes: 28 });

/**
 * The network sets this much of the giver's own test XLM aside while an
 * envelope waits: half a test XLM for each wallet it names, and it names two.
 * It stays in the giver's wallet and is free again once the envelope is taken.
 */
export const SET_ASIDE = STROOPS_PER_UNIT;

/**
 * What stays in the giver's wallet for the network's small fees, as a wallet
 * with nothing to spare could not even pay for taking an envelope back: ten
 * times the most that one step may cost here.
 */
export const KEPT_FOR_FEES = STROOPS_PER_UNIT / BigInt(100);

/** The most records in one page of a list: even the longest rules a stranger can write keep it under `MAX_ANSWER_BYTES`. */
export const READ_MOST = 50;

export type Gift = {
  readonly from: string;
  readonly to: string;
  readonly stroops: bigint;
  /** The second it can first be opened, or `null` for right away. */
  readonly opensAt: number | null;
  /** How many days the receiver has to open it. After them it is the giver's to take back. */
  readonly days: number;
  readonly note: string;
};

export type GiftProblem = 'address' | 'self' | 'amount' | 'past' | 'too-far' | 'days' | 'note';

/** How many bytes `note` takes on the network: "s" is one, "ş" is two. */
export function noteBytes(note: string): number {
  return new TextEncoder().encode(note).length;
}

/** The first thing that keeps `gift` from being sent at the second `now`, or `null`. */
export function giftProblem(gift: Gift, now: number): GiftProblem | null {
  if (!isAccountAddress(gift.to)) return 'address';
  if (gift.to === gift.from) return 'self';
  if (gift.stroops < GIFT_LIMITS.leastStroops) return 'amount';
  if (gift.opensAt !== null && !(Number.isSafeInteger(gift.opensAt) && gift.opensAt >= now)) return 'past';
  if (gift.opensAt !== null && gift.opensAt > now + GIFT_LIMITS.mostDaysAhead * DAY) return 'too-far';
  if (!Number.isSafeInteger(gift.days) || gift.days < GIFT_LIMITS.leastDays || gift.days > GIFT_LIMITS.mostDays) return 'days';
  return noteBytes(gift.note) > GIFT_LIMITS.noteBytes ? 'note' : null;
}

/** The second an envelope becomes the giver's again. */
export function backAtOf(opensAt: number, days: number): number {
  return opensAt + days * DAY;
}

/** The two wallets of an envelope, each with its rule. */
export function giftClaimants(from: string, to: string, opensAt: number, backAt: number): Claimant[] {
  const before = (second: number) => Claimant.predicateBeforeAbsoluteTime(String(second));
  const notBefore = (second: number) => Claimant.predicateNot(before(second));
  return [
    new Claimant(to, Claimant.predicateAnd(notBefore(opensAt), before(backAt))),
    new Claimant(from, notBefore(backAt)),
  ];
}

/** The network's own clock: the second at which its newest ledger closed. */
async function networkSecond(endpoints?: Endpoints): Promise<{ readonly ok: true; readonly second: number } | Refused> {
  const answer = await askList('ledgers?order=desc&limit=1', endpoints);
  if (!answer.ok) return answer;
  const [newest] = answer.records;
  const second = isRecord(newest) ? secondsOf(newest.closed_at) : null;
  return second === null ? { ok: false, reason: 'unexpected-answer' } : { ok: true, second };
}

/**
 * Seals `gift` and sends it. The giver's wallet signs; the note travels with
 * it, for anyone to read. "Right away" is the network's second, not this
 * computer's: with a clock an hour ahead nobody could open it for an hour.
 */
export async function sendGift(gift: Gift, onStage?: OnStage, endpoints?: Endpoints): Promise<ChangeEnd> {
  if (giftProblem(gift, Math.floor(Date.now() / 1000)) !== null) return { ok: false, reason: 'invalid-value', hash: null };
  onStage?.('preparing');
  const opens = gift.opensAt === null ? await networkSecond(endpoints) : ({ ok: true, second: gift.opensAt } as const);
  if (!opens.ok) return { ok: false, reason: opens.reason, hash: null };
  const claimants = () => giftClaimants(gift.from, gift.to, opens.second, backAtOf(opens.second, gift.days));
  return changeAccount(
    gift.from,
    () => [Operation.createClaimableBalance({ asset: Asset.native(), amount: formatTestMoney(gift.stroops), claimants: claimants() })],
    onStage,
    gift.note === '' ? undefined : Memo.text(gift.note),
    endpoints,
  );
}

function take(wallet: string, id: string, onStage?: OnStage, endpoints?: Endpoints): Promise<ChangeEnd> {
  return changeAccount(wallet, () => [Operation.claimClaimableBalance({ balanceId: id })], onStage, undefined, endpoints);
}

/** The receiver takes what is in the envelope. */
export const openGift = take;
/** The giver takes an unopened envelope back. To the network it is the same step: the date decides whose it is. */
export const takeBack = take;

export type GiftRefusal = 'cannot-take' | 'gone' | 'low-reserve';

const REFUSALS: ReadonlyMap<string, GiftRefusal> = new Map([
  ['op_cannot_claim', 'cannot-take'],
  ['op_does_not_exist', 'gone'],
  ['op_low_reserve', 'low-reserve'],
]);

/** What the network's own names for a refused step mean for an envelope, or `null` when they say nothing about one. */
export function giftRefusal(codes: ResultCodes | undefined): GiftRefusal | null {
  return codes?.operations.map((code) => REFUSALS.get(code)).find((refusal) => refusal !== undefined) ?? null;
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

export type Envelope = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly stroops: bigint;
  /** When it was sealed, or `null` when the network did not say. */
  readonly sentAt: number | null;
  readonly opensAt: number;
  readonly backAt: number;
};

/** `sealed`: nobody can take it yet. `open`: the receiver can. `back`: the giver can. */
export type EnvelopeStage = 'sealed' | 'open' | 'back';

export function stageOf(envelope: Envelope, now: number): EnvelopeStage {
  if (now < envelope.opensAt) return 'sealed';
  return now < envelope.backAt ? 'open' : 'back';
}

/** A moment as the network writes it ("2026-12-26T01:00:00Z"), in seconds. */
function secondsOf(moment: unknown): number | null {
  if (typeof moment !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(moment)) return null;
  const seconds = Date.parse(moment) / 1000;
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}

/** The second in a "before" rule. The network writes it twice, as a date and as a number; both must say the same. */
function beforeOf(rule: unknown): number | null {
  if (!isRecord(rule) || Object.keys(rule).some((name) => name !== 'abs_before' && name !== 'abs_before_epoch')) return null;
  const seconds = secondsOf(rule.abs_before);
  return rule.abs_before_epoch === undefined || rule.abs_before_epoch === String(seconds) ? seconds : null;
}

function notBeforeOf(rule: unknown): number | null {
  return isRecord(rule) && Object.keys(rule).length === 1 ? beforeOf(rule.not) : null;
}

/** The two dates in a receiver's rule. */
function datesOf(rule: unknown): { readonly opensAt: number; readonly backAt: number } | null {
  if (!isRecord(rule) || Object.keys(rule).length !== 1 || !Array.isArray(rule.and) || rule.and.length !== 2) return null;
  const opensAt = notBeforeOf(rule.and[0]);
  const backAt = beforeOf(rule.and[1]);
  return opensAt === null || backAt === null || opensAt >= backAt ? null : { opensAt, backAt };
}

/** Whether the receiver has a whole number of days to open it, as many as this app gives. */
function isWholeDays(seconds: number): boolean {
  return seconds % DAY === 0 && seconds >= GIFT_LIMITS.leastDays * DAY && seconds <= GIFT_LIMITS.mostDays * DAY;
}

/**
 * One of the network's records as an envelope, or `null` for anything that is
 * not what {@link sendGift} makes: other rules, another currency, less than an
 * envelope holds (opening it could cost more than it gives) or another number
 * of days. How far ahead it opens is not checked: only its giver's clock knew. The giver must be the wallet whose
 * test XLM is set aside for it: otherwise anyone could write another person's
 * wallet there as the giver.
 */
export function readEnvelope(record: unknown): Envelope | null {
  if (!isRecord(record) || typeof record.id !== 'string' || !/^[0-9a-f]{72}$/u.test(record.id)) return null;
  const stroops = toStroops(record.amount);
  if (record.asset !== 'native' || stroops === null || stroops < GIFT_LIMITS.leastStroops || !Array.isArray(record.claimants) || record.claimants.length !== 2) return null;
  const named: readonly unknown[] = record.claimants;
  for (const [receiver, giver] of [named, [...named].reverse()]) {
    if (!isRecord(receiver) || !isRecord(giver)) return null;
    const dates = datesOf(receiver.predicate);
    if (dates === null || notBeforeOf(giver.predicate) !== dates.backAt || !isWholeDays(dates.backAt - dates.opensAt)) continue;
    const { destination: to } = receiver;
    const { destination: from } = giver;
    if (!isAccountAddress(to) || !isAccountAddress(from) || to === from || record.sponsor !== from) return null;
    return { id: record.id, from, to, stroops, sentAt: secondsOf(record.last_modified_time), ...dates };
  }
  return null;
}

type Refused = { readonly ok: false; readonly reason: StellarProblem };

/** The records of one of Horizon's lists. */
async function askList(path: string, endpoints?: Endpoints): Promise<{ readonly ok: true; readonly records: readonly unknown[] } | Refused> {
  const answer = await requestJson(joinUrl(resolveEndpoints(endpoints).horizonUrl, path), { method: 'GET', timeoutMs: 15_000 });
  if (answer.kind === 'unreachable' || answer.status >= 500) return { ok: false, reason: 'unreachable' };
  if (answer.status === 429) return { ok: false, reason: 'busy' };
  const inside = answer.status === 200 && isRecord(answer.body) ? answer.body._embedded : null;
  return isRecord(inside) && Array.isArray(inside.records) ? { ok: true, records: inside.records } : { ok: false, reason: 'unexpected-answer' };
}

/** Up to `pages` pages of one of Horizon's lists, newest first, and whether there may be more. */
async function askPages(path: string, pages: number, endpoints?: Endpoints): Promise<{ readonly ok: true; readonly records: readonly unknown[]; readonly more: boolean } | Refused> {
  const records: unknown[] = [];
  let after = '';
  for (let page = 0; page < pages; page += 1) {
    const answer = await askList(`${path}&order=desc&limit=${READ_MOST}${after}`, endpoints);
    if (!answer.ok) return answer;
    records.push(...answer.records);
    if (answer.records.length < READ_MOST) return { ok: true, records, more: false };
    if (page + 1 === pages) break;
    const last = answer.records.at(-1);
    if (!isRecord(last) || typeof last.paging_token !== 'string') return { ok: false, reason: 'unexpected-answer' };
    after = `&cursor=${encodeURIComponent(last.paging_token)}`;
  }
  return { ok: true, records, more: true };
}

export type Envelopes = {
  /** Waiting for this wallet, newest first. */
  readonly received: readonly Envelope[];
  /** Sent by this wallet and not taken yet, newest first. */
  readonly sent: readonly Envelope[];
  /** What else waits for this wallet or was set up by it, in a shape this app does not make. */
  readonly others: number;
  /** The network may have older ones that were not read. */
  readonly more: boolean;
};

/**
 * The envelopes `wallet` can see. One that was opened or taken back is gone
 * from the network's lists. The giver is named in an envelope too, so the
 * first list also holds what the wallet sent: `from` and `to` sort them.
 *
 * Anyone can name this wallet in as many records as they like, so the newest
 * page may hold nothing but a stranger's: `pages` reads on to older ones.
 */
export async function readEnvelopes(wallet: string, pages = 1, endpoints?: Endpoints): Promise<({ readonly ok: true } & Envelopes) | Refused> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  const list = (role: string) => askPages(`claimable_balances?${role}=${wallet}`, pages, endpoints);
  const [naming, made] = await Promise.all([list('claimant'), list('sponsor')]);
  if (!naming.ok) return naming;
  if (!made.ok) return made;
  const envelopes = new Map<string, Envelope>();
  const others = new Set<unknown>();
  for (const record of [...naming.records, ...made.records]) {
    const envelope = readEnvelope(record);
    if (envelope !== null && (envelope.to === wallet || envelope.from === wallet)) envelopes.set(envelope.id, envelope);
    else others.add(isRecord(record) ? record.id : record);
  }
  const found = [...envelopes.values()];
  return {
    ok: true,
    received: found.filter((envelope) => envelope.to === wallet),
    sent: found.filter((envelope) => envelope.from === wallet),
    others: others.size,
    more: naming.more || made.more,
  };
}

/** Marks that show nothing, or that turn the words around them: a stranger's note does not bring them onto the page. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]+/gu;

/** Something to see: not only marks, spaces and the two letters that are drawn as nothing. */
const SEEN = /[^\p{Cc}\p{Cf}\p{Z}\p{M}\u2800\u3164]/u;

/** The note that travelled with an envelope, or `null` when the giver wrote none. */
export async function readNote(envelope: Envelope, endpoints?: Endpoints): Promise<{ readonly ok: true; readonly note: string | null } | Refused> {
  const answer = await askList(`claimable_balances/${envelope.id}/transactions?order=asc&limit=1`, endpoints);
  if (!answer.ok) return answer;
  const [made] = answer.records;
  if (!isRecord(made) || made.source_account !== envelope.from) return { ok: false, reason: 'unexpected-answer' };
  const note = made.memo_type === 'text' && typeof made.memo === 'string' ? made.memo.replace(UNSEEN, ' ').trim() : '';
  return { ok: true, note: !SEEN.test(note) ? null : [...note].slice(0, GIFT_LIMITS.noteBytes).join('') };
}
