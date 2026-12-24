/**
 * What the stand-in test network answers to this app's own questions. The app
 * has no contract: its envelopes are Stellar's own records, read from Horizon.
 * At the start two wait for the wallet, and two that it sent have come due.
 * `state.changes` holds what went through since.
 */

import { DAY, ME, YOU, balance, claimantsIn, idOf, list, making, newestLedger, ruleAsWritten } from '../gift/horizon.mjs';

/** No page of this app asks a contract. */
export function answer() {
  throw new Error('this app asks no contract');
}

const now = () => Math.floor(Date.now() / 1000);
const atStart = () => [
  balance({ id: idOf(1), from: YOU, to: ME, amount: '40.0000000', opensAt: now() - DAY }),
  balance({ id: idOf(2), from: YOU, to: ME, amount: '40.0000000', opensAt: now() - 2 * DAY }),
  balance({ id: idOf(3), amount: '15.0000000', opensAt: now() - 40 * DAY }),
  balance({ id: idOf(4), amount: '15.0000000', opensAt: now() - 41 * DAY }),
];
/** Every envelope that ever was, those the page made after the others. */
const everMade = (state) => {
  const steps = state.changes.flatMap(({ operations }) => operations).filter(({ type }) => type === 'createClaimableBalance');
  const made = steps.map((step, at) => {
    const claimants = claimantsIn(step).map(({ destination, rule }) => ({ destination, predicate: ruleAsWritten(rule) }));
    return balance({ id: idOf(100 + at), amount: step.amount, claimants, sentAt: now() });
  });
  return [...made.reverse(), ...atStart()];
};
const takenIn = (state) => state.changes.flatMap(({ operations }) => operations).filter(({ type }) => type === 'claimClaimableBalance').map(({ balanceId }) => balanceId);

export function read(url, state) {
  if (url.pathname.endsWith('/ledgers')) return list([newestLedger(now())]);
  if (url.pathname.endsWith('/claimable_balances')) {
    const taken = takenIn(state);
    const waiting = everMade(state).filter(({ id }) => !taken.includes(id));
    const sponsor = url.searchParams.get('sponsor');
    const claimant = url.searchParams.get('claimant');
    return list(waiting.filter((record) => (sponsor === null ? record.claimants.some(({ destination }) => destination === claimant) : record.sponsor === sponsor)));
  }
  const note = /\/claimable_balances\/([0-9a-f]{72})\/transactions$/u.exec(url.pathname);
  if (note !== null) return list([making({ from: everMade(state).find(({ id }) => id === note[1]).sponsor, note: 'İyi ki doğdun' })]);
  return undefined;
}

/** The whole test XLM in the wallet. What the network sets aside stays in it, so it is counted here too. */
export function holds(state) {
  const amounts = new Map(everMade(state).map(({ id, amount }) => [id, Number(amount)]));
  const given = everMade(state).filter(({ id }) => Number.parseInt(id, 16) >= 100).reduce((sum, { amount }) => sum + Number(amount), 0);
  return 10_000 - given + takenIn(state).reduce((sum, id) => sum + amounts.get(id), 0);
}
