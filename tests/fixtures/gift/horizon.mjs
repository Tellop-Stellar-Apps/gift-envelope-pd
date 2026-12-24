/**
 * What the test network answers about envelopes, for the checks: the records
 * are written the way the real test network wrote them on 24 December 2026,
 * with the test wallets in place of the real ones.
 */

import { Claimant, StrKey } from '@stellar/stellar-sdk';

import { FRIEND, WALLET } from '../stellar/fake-network.mjs';

export const ME = WALLET.publicKey();
export const YOU = FRIEND.publicKey();
export const DAY = 86_400;

/** A moment the way the network writes it. */
export const written = (second) => new Date(second * 1000).toISOString().replace('.000Z', 'Z');
export const before = (second) => ({ abs_before: written(second), abs_before_epoch: String(second) });
export const not = (rule) => ({ not: rule });
export const and = (...rules) => ({ and: rules });
export const or = (...rules) => ({ or: rules });
export const ALWAYS = { unconditional: true };

/** The second at which the clock here shows what it shows now, `days` days later on the calendar. */
export function daysFromNow(days) {
  const moment = new Date();
  moment.setDate(moment.getDate() + days);
  return Math.floor(moment.getTime() / 1000);
}

/** An envelope's id, made from a small number. */
export const idOf = (number) => `00000000${number.toString(16).padStart(64, '0')}`;

/** A record in the network's own shape. Without `claimants` it is an envelope of this app. */
export function balance({ id = idOf(1), from = ME, to = YOU, amount = '25.0000000', asset = 'native', sponsor = from, opensAt = 1_800_000_000, backAt = opensAt + 30 * DAY, sentAt = opensAt - DAY, claimants }) {
  return {
    id,
    asset,
    amount,
    sponsor,
    last_modified_ledger: 6_414_633,
    last_modified_time: written(sentAt),
    claimants: claimants ?? [
      { destination: to, predicate: and(not(before(opensAt)), before(backAt)) },
      { destination: from, predicate: not(before(backAt)) },
    ],
    flags: { clawback_enabled: false },
    paging_token: `6414633-${id}`,
  };
}

/** The network's newest ledger, as far as its clock is read from it. */
export const newestLedger = (second) => ({ closed_at: typeof second === 'number' ? written(second) : second });

/** A page of records. */
export const list = (records) => ({ _embedded: { records } });

/** The change that made an envelope, as far as a note is read from it. */
export const making = ({ from = ME, note }) => ({
  successful: true,
  source_account: from,
  created_at: written(1_799_900_000),
  memo_type: note === undefined ? 'none' : 'text',
  ...(note === undefined ? {} : { memo: note }),
});

/** A rule of a built change, as the network would write it in its answers. */
export function ruleAsWritten(rule) {
  switch (rule.switch().name) {
    case 'claimPredicateUnconditional':
      return ALWAYS;
    case 'claimPredicateAnd':
      return and(...rule.andPredicates().map(ruleAsWritten));
    case 'claimPredicateOr':
      return or(...rule.orPredicates().map(ruleAsWritten));
    case 'claimPredicateNot':
      return not(ruleAsWritten(rule.notPredicate()));
    case 'claimPredicateBeforeAbsoluteTime':
      return before(Number(rule.absBefore().toString()));
    default:
      throw new Error(`no answer written for ${rule.switch().name}`);
  }
}

/** Whether the network lets a wallet under `rule` take the money in a ledger that closes at `second` (Stellar's CAP-23). */
export function letsTake(rule, second) {
  switch (rule.switch().name) {
    case 'claimPredicateUnconditional':
      return true;
    case 'claimPredicateAnd':
      return rule.andPredicates().every((part) => letsTake(part, second));
    case 'claimPredicateOr':
      return rule.orPredicates().some((part) => letsTake(part, second));
    case 'claimPredicateNot':
      return !letsTake(rule.notPredicate(), second);
    case 'claimPredicateBeforeAbsoluteTime':
      return BigInt(second) < BigInt(rule.absBefore().toString());
    default:
      throw new Error(`no rule written for ${rule.switch().name}`);
  }
}

/** The claimants of a built change, read back from the bytes the wallet signs. */
export const claimantsIn = (operation) =>
  operation.claimants.map((claimant) => {
    const read = claimant instanceof Claimant ? claimant : Claimant.fromXDR(claimant);
    if (!StrKey.isValidEd25519PublicKey(read.destination)) throw new Error('not a wallet');
    return { destination: read.destination, rule: read.predicate };
  });
