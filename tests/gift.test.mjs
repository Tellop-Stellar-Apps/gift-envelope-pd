/**
 * `lib/stellar/gift.ts`: who can take an envelope at which second, what may be
 * sent, and what is read back. Nothing reaches a network: sending runs on the
 * stand-in of `tests/fixtures/press/`, reading on written answers.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ALWAYS, DAY, ME, YOU, and, balance, before, claimantsIn, idOf, letsTake, list, making, newestLedger, not, or, ruleAsWritten, written } from './fixtures/gift/horizon.mjs';
import { browser, standInNetwork } from './fixtures/press/page.mjs';
import { BENEFICIARY, CONTRACT_ID, ENDPOINTS, HORIZON, installFakeNetwork, readBack } from './fixtures/stellar/fake-network.mjs';

const { GIFT_LIMITS, READ_MOST, backAtOf, giftClaimants, giftProblem, giftRefusal, noteBytes, openGift, readEnvelope, readEnvelopes, readNote, sendGift, stageOf, takeBack } =
  await import('../lib/stellar/gift.ts');

const NOW = 1_800_000_000;
const XLM = BigInt(10_000_000);
const gift = (changes = {}) => ({ from: ME, to: YOU, stroops: BigInt(25) * XLM, opensAt: NOW + 3 * DAY, days: 30, note: '', ...changes });

/* Who can take it, and when */

test('from the opening second on, exactly one of the two can take it, and nobody before', () => {
  const opensAt = NOW + 3 * DAY;
  const backAt = backAtOf(opensAt, 30);
  assert.equal(backAt, opensAt + 30 * DAY);
  const [receiver, giver] = giftClaimants(ME, YOU, opensAt, backAt);
  assert.equal(receiver.destination, YOU);
  assert.equal(giver.destination, ME);
  const canTake = (second) => [letsTake(receiver.predicate, second), letsTake(giver.predicate, second)];
  for (const second of [0, NOW, opensAt - 1]) assert.deepEqual(canTake(second), [false, false], `${second}`);
  for (const second of [opensAt, opensAt + 1, backAt - 1]) assert.deepEqual(canTake(second), [true, false], `${second}`);
  for (const second of [backAt, backAt + 1, backAt + 5_000 * DAY]) assert.deepEqual(canTake(second), [false, true], `${second}`);
});

test('what the page says of an envelope is what the network allows, at every edge', () => {
  const opensAt = NOW;
  const backAt = backAtOf(opensAt, 1);
  const [receiver, giver] = giftClaimants(ME, YOU, opensAt, backAt);
  const envelope = readEnvelope(balance({ opensAt, backAt }));
  for (const second of [opensAt - 1, opensAt, backAt - 1, backAt]) {
    const stage = stageOf(envelope, second);
    assert.equal(stage === 'open', letsTake(receiver.predicate, second), `the receiver at ${second}`);
    assert.equal(stage === 'back', letsTake(giver.predicate, second), `the giver at ${second}`);
  }
});

/* What may be sent */

test('each limit holds exactly on it and not one step past it', () => {
  const cases = [
    [{}, null],
    [{ to: 'G-not-a-wallet' }, 'address'],
    [{ to: CONTRACT_ID }, 'address'],
    [{ to: ME }, 'self'],
    [{ stroops: GIFT_LIMITS.leastStroops }, null],
    [{ stroops: GIFT_LIMITS.leastStroops - BigInt(1) }, 'amount'],
    [{ opensAt: null }, null],
    [{ opensAt: NOW }, null],
    [{ opensAt: NOW - 1 }, 'past'],
    [{ opensAt: Number.NaN }, 'past'],
    [{ opensAt: NOW + 365 * DAY }, null],
    [{ opensAt: NOW + 365 * DAY + 1 }, 'too-far'],
    [{ days: 1 }, null],
    [{ days: 0 }, 'days'],
    [{ days: 90 }, null],
    [{ days: 91 }, 'days'],
    [{ days: 1.5 }, 'days'],
    [{ note: 'ş'.repeat(14) }, null],
    [{ note: `${'ş'.repeat(14)}s` }, 'note'],
    [{ note: 'x'.repeat(28) }, null],
    [{ note: 'x'.repeat(29) }, 'note'],
  ];
  for (const [changes, problem] of cases) assert.equal(giftProblem(gift(changes), NOW), problem, JSON.stringify(changes, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
});

test('a note is counted in bytes, as the network counts it', () => {
  assert.equal(noteBytes('Doğum günün kutlu olsun!'), 24 + 3);
  assert.equal(noteBytes('🎁'), 4);
});

async function inBrowser(check, networkSecond = Math.floor(Date.now() / 1000)) {
  const asksNoContract = () => {
    throw new Error('an envelope asks no contract');
  };
  const network = standInNetwork(asksNoContract, undefined, (url) => (url.pathname.endsWith('/ledgers') ? list([newestLedger(networkSecond)]) : undefined));
  const sent = [];
  const { sign } = globalThis.standInVarial;
  globalThis.standInVarial.sign = (change) => {
    sent.push(readBack(change));
    return sign(change);
  };
  try {
    browser().openTab();
    await check({ state: network.state, sent });
  } finally {
    network.restore();
  }
}

test('an envelope is sealed in one step: test XLM, both wallets with their dates, and the note', async () => {
  await inBrowser(async ({ sent }) => {
    const opensAt = Math.floor(Date.now() / 1000) + 3 * DAY;
    const end = await sendGift(gift({ stroops: BigInt(125_000_000), opensAt, note: 'İyi ki doğdun' }));
    assert.equal(end.ok, true);
    const [{ operations, memo }] = sent;
    assert.equal(operations.length, 1);
    const [step] = operations;
    assert.equal(step.type, 'createClaimableBalance');
    assert.equal(step.asset.isNative(), true);
    assert.equal(step.amount, '12.5000000');
    assert.equal(memo.type, 'text');
    assert.equal(memo.value.toString(), 'İyi ki doğdun');
    // The bytes the wallet signed, read by this app's own reader.
    const claimants = claimantsIn(step).map(({ destination, rule }) => ({ destination, predicate: ruleAsWritten(rule) }));
    const read = readEnvelope(balance({ claimants, amount: step.amount }));
    assert.deepEqual([read.from, read.to, read.stroops, read.opensAt, read.backAt], [ME, YOU, BigInt(125_000_000), opensAt, opensAt + 30 * DAY]);
  });
});

test('“right away” opens at the network’s own second, also when this computer’s clock is wrong, and no note sends none', async () => {
  for (const wrongBy of [0, 3_600, 30 * DAY]) {
    const second = Math.floor(Date.now() / 1000) - wrongBy;
    await inBrowser(async ({ sent }) => {
      assert.equal((await sendGift(gift({ opensAt: null, days: 1 }))).ok, true);
      const [receiver, giver] = claimantsIn(sent[0].operations[0]);
      const canTake = (at) => [letsTake(receiver.rule, at), letsTake(giver.rule, at)];
      assert.deepEqual([second - 1, second, second + DAY - 1, second + DAY].map(canTake), [[false, false], [true, false], [true, false], [false, true]], `wrong by ${wrongBy}`);
      assert.equal(sent[0].memo.type, 'none');
    }, second);
  }
});

test('“right away” sends nothing while the network does not tell its time', async () => {
  await inBrowser(async ({ state }) => {
    assert.deepEqual(await sendGift(gift({ opensAt: null })), { ok: false, reason: 'unexpected-answer', hash: null });
    assert.equal(state.approvals, 0);
  }, 'soon');
});

test('what may not be sent never reaches the wallet', async () => {
  await inBrowser(async ({ state }) => {
    for (const changes of [{ to: ME }, { stroops: BigInt(1) }, { opensAt: NOW - 400 * DAY }, { days: 91 }, { note: 'x'.repeat(29) }]) {
      assert.deepEqual(await sendGift(gift({ opensAt: null, ...changes })), { ok: false, reason: 'invalid-value', hash: null });
    }
    assert.equal((await openGift(ME, 'not-an-id')).reason, 'invalid-value');
    assert.equal(state.approvals, 0);
  });
});

test('opening and taking back are the same step, on the envelope named', async () => {
  for (const change of [openGift, takeBack]) {
    await inBrowser(async ({ sent }) => {
      assert.equal((await change(ME, idOf(7))).ok, true);
      assert.deepEqual(sent[0].operations.map(({ type, balanceId }) => [type, balanceId]), [['claimClaimableBalance', idOf(7)]]);
    });
  }
});

test('the network’s own refusals of a step have a meaning for an envelope', () => {
  assert.equal(giftRefusal({ operations: ['op_cannot_claim'] }), 'cannot-take');
  assert.equal(giftRefusal({ operations: ['op_does_not_exist'] }), 'gone');
  assert.equal(giftRefusal({ operations: ['op_low_reserve'] }), 'low-reserve');
  assert.equal(giftRefusal({ transaction: 'tx_failed', operations: ['op_underfunded'] }), null);
  assert.equal(giftRefusal(undefined), null);
});

/* Reading an envelope */

const receiverRule = and(not(before(NOW)), before(NOW + DAY));
const giverRule = not(before(NOW + DAY));
const withRules = (receiver, giver, more = {}) => balance({ ...more, claimants: [{ destination: YOU, predicate: receiver }, { destination: ME, predicate: giver }] });

test('this app’s own envelope is read whole, whichever wallet the network names first', () => {
  const record = balance({ opensAt: NOW, backAt: NOW + DAY, sentAt: NOW - 60 });
  const envelope = { id: idOf(1), from: ME, to: YOU, stroops: BigInt(25) * XLM, sentAt: NOW - 60, opensAt: NOW, backAt: NOW + DAY };
  assert.deepEqual(readEnvelope(record), envelope);
  assert.deepEqual(readEnvelope({ ...record, claimants: [...record.claimants].reverse() }), envelope);
  assert.deepEqual(readEnvelope({ ...record, last_modified_time: 'yesterday' }), { ...envelope, sentAt: null });
  // An older answer without the second spelling of a date.
  const plain = { abs_before: written(NOW + DAY) };
  assert.deepEqual(readEnvelope(withRules(and(not({ abs_before: written(NOW) }), plain), not(plain), { sentAt: NOW - 60 })), envelope);
});

test('any other rule is not an envelope of this app', () => {
  const late = before(NOW + DAY);
  const odd = {
    'always, both': [ALWAYS, ALWAYS],
    'the receiver always': [ALWAYS, giverRule],
    'no opening date': [late, giverRule],
    'no last day': [not(before(NOW)), giverRule],
    'either instead of both': [or(not(before(NOW)), late), giverRule],
    'the two dates the other way round': [and(late, not(before(NOW))), giverRule],
    'it closes as it opens': [and(not(late), late), giverRule],
    'a second when both can take it': [receiverRule, not(before(NOW + DAY - 1))],
    'a second when neither can': [receiverRule, not(before(NOW + DAY + 1))],
    'the giver always': [receiverRule, ALWAYS],
    'the giver before': [receiverRule, late],
    'three parts': [and(not(before(NOW)), late, late), giverRule],
    'one part': [and(late), giverRule],
    'rules inside rules': [and(and(not(before(NOW)), late), late), giverRule],
    'not of not': [and(not(not(before(NOW))), late), giverRule],
    'not of both': [not(and(before(NOW), late)), giverRule],
    'a time counted from the sending': [and(not({ rel_before: '3600' }), { rel_before: '7200' }), not({ rel_before: '7200' })],
    'two spellings that disagree': [and(not(before(NOW)), { ...late, abs_before_epoch: String(NOW + 2 * DAY) }), giverRule],
    'a second rule beside the first': [{ ...receiverRule, unconditional: true }, giverRule],
    'a second rule beside a date': [and(not(before(NOW)), { ...late, not: late }), giverRule],
    'a date far past what a page can show': [and(not(before(NOW)), { abs_before: '+292277026596-12-04T15:30:07Z', abs_before_epoch: '9223372036854775807' }), giverRule],
    'a number for a date': [and(not({ abs_before: NOW }), late), giverRule],
    'nothing': [{}, {}],
    'not a rule': [null, 'soon'],
    'a list': [[receiverRule], giverRule],
    'open for a second': [and(not(before(NOW)), before(NOW + 1)), not(before(NOW + 1))],
    'open for a day and a half': [and(not(before(NOW)), before(NOW + 1.5 * DAY)), not(before(NOW + 1.5 * DAY))],
    'open for longer than this app lets it': [and(not(before(NOW)), before(NOW + 91 * DAY)), not(before(NOW + 91 * DAY))],
  };
  assert.notEqual(readEnvelope(withRules(receiverRule, giverRule)), null, 'the pair they are all made from is one');
  for (const [what, [receiver, giver]] of Object.entries(odd)) assert.equal(readEnvelope(withRules(receiver, giver)), null, what);
});

test('anything else that is off about a record makes it no envelope', () => {
  const good = balance({ opensAt: NOW });
  const wallet = (at, destination) => good.claimants.map((claimant, place) => (place === at ? { ...claimant, destination } : claimant));
  const odd = {
    'another currency': { asset: `USDC:${BENEFICIARY.publicKey()}` },
    'someone else paid for it': { sponsor: BENEFICIARY.publicKey() },
    'nobody named as paying': { sponsor: undefined },
    'one wallet': { claimants: good.claimants.slice(0, 1) },
    'three wallets': { claimants: [...good.claimants, { destination: BENEFICIARY.publicKey(), predicate: ALWAYS }] },
    'the same wallet twice': { claimants: wallet(0, ME) },
    'not a wallet': { claimants: wallet(0, 'GABC') },
    'no wallets': { claimants: null },
    'nothing inside': { amount: '0.0000000' },
    'less than an envelope of this app holds': { amount: '0.9999999' },
    'less than nothing': { amount: '-1.0000000' },
    'a number for an amount': { amount: true },
    'a short id': { id: '00ff' },
    'an id that is an address': { id: `../accounts/${ME}`.padEnd(72, '0') },
  };
  for (const [what, changes] of Object.entries(odd)) assert.equal(readEnvelope({ ...good, ...changes }), null, what);
  for (const record of [null, undefined, 'envelope', 7, []]) assert.equal(readEnvelope(record), null);
});

/* Reading the lists */

async function reading(answers, check) {
  const network = installFakeNetwork();
  network.horizon('claimable_balances', ({ url }) => {
    const role = new URL(url).searchParams.has('claimant') ? 'claimant' : 'sponsor';
    const answer = answers[role];
    return answer instanceof Response ? answer : Response.json(answer);
  });
  try {
    await check(network);
    assert.deepEqual(network.unexpected, []);
  } finally {
    network.restore();
  }
}

test('envelopes are sorted by who gave them; anything else is counted once', async () => {
  const forMe = balance({ id: idOf(1), from: YOU, to: ME });
  const older = balance({ id: idOf(2), from: YOU, to: ME });
  const mine = balance({ id: idOf(3) });
  const stranger = balance({ id: idOf(4), from: YOU, to: ME, claimants: [{ destination: ME, predicate: ALWAYS }] });
  const other = balance({ id: idOf(5), claimants: [{ destination: ME, predicate: ALWAYS }] });
  const ofTwoOthers = balance({ id: idOf(6), from: YOU, to: BENEFICIARY.publicKey() });
  await reading({ claimant: list([forMe, mine, stranger, older, other, ofTwoOthers]), sponsor: list([mine, other]) }, async (network) => {
    const read = await readEnvelopes(ME, 1, ENDPOINTS);
    assert.equal(read.ok, true);
    assert.deepEqual(read.received.map(({ id }) => id), [idOf(1), idOf(2)]);
    assert.deepEqual(read.sent.map(({ id }) => id), [idOf(3)]);
    assert.equal(read.others, 3);
    assert.equal(read.more, false);
    assert.deepEqual(
      network.requests.map(({ url }) => url),
      ['claimant', 'sponsor'].map((role) => `${HORIZON}/claimable_balances?${role}=${ME}&order=desc&limit=50`),
    );
  });
});

test('a full list says that there may be more', async () => {
  const full = Array.from({ length: READ_MOST }, (_, at) => balance({ id: idOf(at + 1), from: YOU, to: ME }));
  await reading({ claimant: list(full), sponsor: list([]) }, async () => assert.equal((await readEnvelopes(ME, 1, ENDPOINTS)).more, true));
  await reading({ claimant: list(full.slice(1)), sponsor: list([]) }, async () => assert.equal((await readEnvelopes(ME, 1, ENDPOINTS)).more, false));
});

test('a stranger who fills the newest page does not hide an older envelope: more pages reach it', async () => {
  const strange = Array.from({ length: 2 * READ_MOST }, (_, at) => balance({ id: idOf(1_000 - at), from: YOU, to: ME, claimants: [{ destination: ME, predicate: ALWAYS }] }));
  const all = [...strange, balance({ id: idOf(1), from: YOU, to: ME })];
  const asked = [];
  const network = installFakeNetwork();
  network.horizon('claimable_balances', ({ url }) => {
    const { searchParams } = new URL(url);
    if (searchParams.has('sponsor')) return Response.json(list([]));
    const cursor = searchParams.get('cursor');
    asked.push(cursor);
    const from = cursor === null ? 0 : all.findIndex(({ paging_token }) => paging_token === cursor) + 1;
    return Response.json(list(all.slice(from, from + Number(searchParams.get('limit')))));
  });
  try {
    for (const [pages, received, others, more] of [[1, 0, 50, true], [2, 0, 100, true], [3, 1, 100, false], [8, 1, 100, false]]) {
      const read = await readEnvelopes(ME, pages, ENDPOINTS);
      assert.deepEqual([read.received.length, read.others, read.more], [received, others, more], `${pages} pages`);
    }
    assert.equal(asked.length, 1 + 2 + 3 + 3, 'and nothing is asked past the end of the list');
    // One page that is missed is told; what was read before it does not stand for the whole.
    all[READ_MOST - 1].paging_token = undefined;
    assert.deepEqual(await readEnvelopes(ME, 2, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  } finally {
    network.restore();
  }
});

test('a list that cannot be read says why, and never looks empty', async () => {
  for (const [answer, reason] of [
    [Response.json({}, { status: 429 }), 'busy'],
    [Response.json({}, { status: 503 }), 'unreachable'],
    [Response.json({}, { status: 404 }), 'unexpected-answer'],
    [new Response('<html>'), 'unexpected-answer'],
    [{ _embedded: { records: 'none' } }, 'unexpected-answer'],
    [{ records: [] }, 'unexpected-answer'],
  ]) {
    await reading({ claimant: list([]), sponsor: answer }, async () => assert.deepEqual(await readEnvelopes(ME, 1, ENDPOINTS), { ok: false, reason }));
  }
  assert.deepEqual(await readEnvelopes('GABC', 1, ENDPOINTS), { ok: false, reason: 'invalid-address' });
});

test('the note is the one that travelled with the envelope, from its giver only', async () => {
  const envelope = readEnvelope(balance({ id: idOf(9) }));
  const note = async (records) => {
    const network = installFakeNetwork();
    network.horizon(`claimable_balances/${idOf(9)}/transactions`, () => Response.json(list(records)));
    try {
      const read = await readNote(envelope, ENDPOINTS);
      assert.equal(network.requests[0].url.split('?')[1], 'order=asc&limit=1');
      return read.ok ? read.note : read.reason;
    } finally {
      network.restore();
    }
  };
  assert.equal(await note([making({ note: ' İyi ki doğdun ' })]), 'İyi ki doğdun');
  assert.equal(await note([making({})]), null);
  assert.equal(await note([making({ note: '   ' })]), null);
  assert.equal(await note([{ ...making({ note: 'x' }), memo_type: 'id' }]), null);
  assert.equal(await note([{ ...making({}), memo_type: 'text', memo: { a: 1 } }]), null);
  // Marks that show nothing: a joiner, a soft hyphen, two fillers and an accent with no letter.
  for (const mark of [0x200d, 0xad, 0x2800, 0x3164, 0x301]) assert.equal(await note([making({ note: String.fromCodePoint(mark, mark) })]), null, mark.toString(16));
  assert.equal(await note([making({ note: '👩‍🚀 🎁' })]), '👩‍🚀 🎁');
  // A mark that turns the words after it around is not carried onto the page.
  assert.equal(await note([making({ note: `a${String.fromCodePoint(0x202e)}b${String.fromCodePoint(10)}c` })]), 'a b c');
  assert.equal(await note([making({ note: 'x'.repeat(500) })]), 'x'.repeat(28));
  assert.equal(await note([making({ from: YOU, note: 'not from the giver' })]), 'unexpected-answer');
  assert.equal(await note([]), 'unexpected-answer');
});
