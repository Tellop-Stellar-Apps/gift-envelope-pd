/**
 * Gift Envelope's page, pressed as a person presses it, on the stand-in
 * network of `tests/fixtures/press/`: an envelope is sent, opened and taken
 * back, each only once however slow the network is.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ALWAYS, DAY, ME, YOU, balance, daysFromNow, idOf, list } from './fixtures/gift/horizon.mjs';
import { answer, holds, read } from './fixtures/press/answers.mjs';
import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';

const { createElement } = await import('react');
const { t } = await import('../lib/i18n/index.js');
const { GiftArea } = await import('../app/gift-area.tsx');
const { WriteForm } = await import('../app/gift-write.tsx');
const { EMPTY_DRAFT } = await import('../app/gift-draft.ts');
const { READ_MOST } = await import('../lib/stellar/gift.ts');
const { dayOf } = await import('../app/gift-days.ts');
const { refusalWords } = await import('../app/gift-words.ts');

const element = () => createElement(GiftArea, { locale: 'en' });
const SEAL = words('gift.sealAction');
const page = { answer, holds, read, element, ready: 'gift.sealAction' };

async function seal(open) {
  open.type(SEAL, YOU, '25');
  return open.press(SEAL);
}

goesThroughOnce({ ...page, what: 'sending an envelope', call: 'createClaimableBalance', left: '9,975 test XLM', start: seal });
goesThroughOnce({
  ...page,
  what: 'opening an envelope',
  call: 'claimClaimableBalance',
  left: '10,040 test XLM',
  ready: 'gift.openAction',
  start: async (open) => open.press(words('gift.openAction')),
});
goesThroughOnce({
  ...page,
  what: 'taking an envelope back',
  call: 'claimClaimableBalance',
  left: '10,015 test XLM',
  ready: 'gift.backAction',
  start: async (open) => open.press(words('gift.backAction')),
});

async function onPage(check, more = {}) {
  const network = standInNetwork(answer, more.holds ?? holds, more.read ?? read);
  try {
    const tabs = browser();
    const open = more.closed ? undefined : await connected(tabs, element, 'gift.sealAction');
    await check(open, network.state, tabs, network);
    assert.deepEqual(network.state.unanswered, []);
  } finally {
    leaveAll();
    network.restore();
  }
}

test('nothing is asked of the network before a wallet is connected, and the page shows its example', async () => {
  const asked = [];
  await onPage(
    async (_, state, tabs) => {
      tabs.openTab();
      const open = openPage(element());
      await open.until(() => open.button(words('wallet.connect')) !== undefined, 'the wallet can be connected');
      await open.settle();
      assert.deepEqual(asked, []);
      assert.equal(state.sent, 0);
      assert.ok(open.text().includes(words('gift.exampleTag')));
      assert.ok(open.text().includes(words('gift.connectToSee')));
      assert.equal(open.button(SEAL).disabled, true);
      assert.ok(!open.text().includes(words('gift.exampleNote')), 'the example is closed');
      open.press(words('gift.exampleOpen'));
      assert.ok(open.text().includes(words('gift.exampleNote')), 'and a press opens it');
    },
    { closed: true, read: (url) => void asked.push(url.href) },
  );
});

test('an envelope is written, drawn as it is written, sealed on the day chosen, and then stands in the list', async () => {
  await onPage(async (open, state) => {
    const day = dayOf(daysFromNow(10));
    open.piece('DateField').onSave(day);
    open.type(SEAL, YOU, '12.5', '18:30', '7', ' İyi ki doğdun ');
    assert.ok(open.text().includes('İyi ki doğdun'), 'the note is drawn on the card');
    assert.ok(open.text().includes('12.5 test XLM'));
    assert.equal(open.press(SEAL), true);
    await open.until(() => open.text().includes('Sealed: 12.5 test XLM'), 'the page says it is sealed');
    const [{ operations, memo }] = state.changes;
    assert.equal(memo.value.toString(), 'İyi ki doğdun');
    const opensAt = new Date(`${day}T18:30:00`).getTime() / 1000;
    const rule = operations[0].claimants[0].predicate;
    assert.equal(rule.andPredicates()[0].notPredicate().absBefore().toString(), String(opensAt));
    assert.equal(rule.andPredicates()[1].absBefore().toString(), String(opensAt + 7 * DAY));
    assert.ok(open.text().includes('Opens in 10 days'), 'the envelope stands in “Sent by you”');
    assert.equal(open.fields(SEAL)[0].value, '', 'the form is empty again');
    assert.equal(open.piece('DateField').value, dayOf(daysFromNow(1)), 'and its day is tomorrow again');
    assert.equal(open.piece('DateField').resetKey, 1, 'which the day field is told to show');
  });
});

test('an opened envelope shows what was in it, with its note, and the other one still waits', async () => {
  await onPage(async (open) => {
    assert.equal(open.text().split(words('gift.openNow')).length - 1, 2);
    open.press(words('gift.openAction'));
    await open.until(() => open.text().includes('40 test XLM is in your wallet.'), 'the page says what was in it');
    await open.settle();
    // The note is somebody else's text: it stands under the words that say so, never on the card beside the amount.
    assert.ok(open.text().includes(`${words('gift.openedStatus')}\n${words('gift.noteFromGiver')}\n“İyi ki doğdun”`), open.text());
    assert.equal(open.text().split('İyi ki doğdun').length - 1, 1, 'it is drawn once');
    assert.equal(open.text().split(words('gift.openNow')).length - 1, 1);
  });
});

test('a note is read only when its envelope is pressed', async () => {
  const asked = [];
  await onPage(
    async (open) => {
      assert.ok(!asked.some((path) => path.endsWith('/transactions')));
      open.press(words('gift.readNote'));
      await open.until(() => open.text().includes('“İyi ki doğdun”'), 'the note is read');
      assert.ok(open.text().includes(`${words('gift.noteFromGiver')}\n“İyi ki doğdun”`), 'and whose words they are is told');
      assert.equal(asked.filter((path) => path.endsWith('/transactions')).length, 1);
    },
    {
      read: (url, state) => {
        asked.push(url.pathname);
        return read(url, state);
      },
    },
  );
});

test('the network’s refusals are told in the app’s own words, and nothing is lost from the page', async () => {
  await onPage(async (open, state) => {
    const refusals = [
      ['gift.openAction', 'op_cannot_claim', 'gift.refusedOpenDate'],
      ['gift.openAction', 'op_does_not_exist', 'gift.refusedGone'],
      ['gift.backAction', 'op_cannot_claim', 'gift.refusedBackDate'],
      ['gift.sealAction', 'op_low_reserve', 'gift.refusedSetAside'],
      ['gift.sealAction', 'tx_too_late', 'gift.refusedLate'],
    ];
    open.type(SEAL, YOU, '25');
    for (const [press, code, said] of refusals) {
      state.refusing = code.startsWith('tx_') ? { transaction: code, operations: [] } : { transaction: 'tx_failed', operations: [code] };
      assert.equal(open.press(words(press)), true, press);
      await open.until(() => open.text().includes(words(said)), said);
      await open.settle();
    }
    assert.deepEqual(state.landed, []);
    assert.equal(open.fields(SEAL)[1].value, '25', 'what was written is still there');
  });
  // The chosen second can pass between the form's check and the sending. This app has no contract to speak of.
  assert.equal(refusalWords('seal', { ok: false, reason: 'invalid-value', hash: null }, 'en'), words('gift.wrongPast'));
});

test('an opened envelope is not offered again while the network’s list still holds it', async () => {
  const waiting = [balance({ id: idOf(1), from: YOU, to: ME, amount: '40.0000000', opensAt: daysFromNow(-1) })];
  await onPage(
    async (open, state) => {
      open.press(words('gift.openAction'));
      await open.until(() => open.text().includes('40 test XLM is in your wallet.'), 'it is opened');
      await open.settle();
      assert.equal(open.button(words('gift.openAction')), undefined);
      assert.deepEqual(state.landed, ['claimClaimableBalance']);
    },
    { read: (url, state) => (url.pathname.endsWith('/claimable_balances') ? list(url.searchParams.has('claimant') ? waiting : []) : read(url, state)) },
  );
});

test('while a change may still go through, every other change of this wallet rests', async () => {
  await onPage(async (open, state) => {
    state.slow = true;
    open.press(words('gift.openAction'));
    await open.until(() => open.lineButton() !== undefined, 'the line about it is there');
    await open.settle();
    for (const button of ['gift.openAction', 'gift.backAction', 'gift.sealAction']) assert.equal(open.button(words(button)).disabled, true, button);
  });
});

test('what has to be put right is said beside its field, and the wallet is not asked', async () => {
  await onPage(async (open, state) => {
    const cases = [
      [['', '25'], words('error.stellarInvalidAddress')],
      [[YOU, '0.5'], words('gift.wrongAmount')],
      [[YOU, ''], words('wallet.amountEmpty')],
      [[YOU, '25', ''], words('gift.wrongNoTime')],
      [[YOU, '25', '09:00', '91'], words('gift.wrongDays')],
      [[YOU, '25', '09:00', '30', 'ş'.repeat(15)], words('gift.wrongNote')],
      // 9,996 for the gift, 1 set aside for it and for each of the two that wait, 1 that stays, and a little for fees.
      [[YOU, '9996', '09:00', '30', ''], t('gift.wrongMoney', 'en', { amount: '10,000.01 test XLM' })],
    ];
    for (const [typed, said] of cases) {
      open.type(SEAL, ...typed);
      assert.equal(open.press(SEAL), true);
      assert.ok(open.text().includes(said), `${said}\n${open.text()}`);
    }
    open.piece('DateField').onSave('2020-01-01');
    open.type(SEAL, YOU, '25');
    open.press(SEAL);
    assert.ok(open.text().includes(words('gift.wrongPast')));
    assert.equal(state.approvals, 0);
  });
});

test('every envelope says where it stands, and what this app did not make is counted, never hidden', async () => {
  const mine = (id, opensAt) => balance({ id: idOf(id), from: YOU, to: ME, opensAt });
  const strange = balance({ id: idOf(9), from: YOU, to: ME, claimants: [{ destination: ME, predicate: ALWAYS }] });
  const shown = [mine(1, daysFromNow(3)), mine(2, daysFromNow(1)), mine(3, daysFromNow(-40)), strange];
  const lists = (records) => ({ read: (url) => (url.pathname.endsWith('/claimable_balances') ? list(url.searchParams.has('claimant') ? records : []) : undefined) });
  await onPage(async (open) => {
    const text = open.text();
    assert.ok(text.includes('Opens in 3 days'));
    assert.ok(text.includes('Opens tomorrow at '));
    assert.ok(text.includes(words('gift.missed')));
    assert.equal(open.button(words('gift.openAction')), undefined, 'none of them can be opened now');
    assert.ok(text.includes(t('gift.others', 'en', { count: '1' })));
    assert.ok(text.includes(words('gift.noneSent')));
    assert.ok(!text.includes(words('gift.more')));
    assert.equal(open.button(words('gift.lookFurther')), undefined);
  }, lists(shown));
  await onPage(async (open) => {
    assert.ok(open.text().includes(words('gift.noneForYou')));
    assert.ok(!open.text().includes(t('gift.others', 'en', { count: '0' })));
  }, lists([]));
});

test('when a stranger fills the newest page, nobody is told that nothing waits, and a press reaches the older ones', async () => {
  const strange = Array.from({ length: READ_MOST }, (_, at) => balance({ id: idOf(900 - at), from: YOU, to: ME, claimants: [{ destination: ME, predicate: ALWAYS }] }));
  let down = false;
  const asked = [];
  const pages = (url) => (url.searchParams.has('sponsor') ? [] : url.searchParams.has('cursor') ? [balance({ id: idOf(1), from: YOU, to: ME, opensAt: daysFromNow(-1) })] : strange);
  await onPage(
    async (open) => {
      assert.ok(open.text().includes(words('gift.more')));
      assert.ok(!open.text().includes(words('gift.noneForYou')));
      assert.ok(!open.text().includes(words('gift.noneSent')));
      assert.equal(open.button(words('gift.openAction')), undefined);
      down = true;
      open.press(words('gift.lookFurther'));
      await open.settle();
      assert.ok(open.text().includes(words('error.stellarBusy')), 'a miss is told');
      down = false;
      asked.length = 0;
      open.press(words('gift.lookAgain'));
      await open.settle();
      assert.deepEqual(asked, ['claimant', 'sponsor'], 'and does not make the next look a longer one');
      open.press(words('gift.lookFurther'));
      await open.until(() => open.button(words('gift.openAction')) !== undefined, 'the older envelope is there');
      assert.ok(!open.text().includes(words('gift.more')));
      assert.equal(open.button(words('gift.lookFurther')), undefined);
      assert.ok(open.text().includes(words('gift.noneSent')), 'the whole list is read now');
      open.press(words('gift.lookAgain'));
      await open.settle();
      assert.ok(open.button(words('gift.openAction')) !== undefined, 'and it is still there when the lists are read again');
    },
    {
      read: (url) => {
        if (!url.pathname.endsWith('/claimable_balances')) return undefined;
        if (down) return Response.json({}, { status: 429 });
        asked.push(url.searchParams.has('claimant') ? 'claimant' : 'sponsor');
        return list(pages(url));
      },
    },
  );
});

test('an envelope whose end was told late leaves the form empty, as any other does, so that no second one is sent', async () => {
  await onPage(async (open, state, _, network) => {
    const late = async () => {
      state.slow = true;
      open.press(SEAL);
      await open.until(() => open.lineButton() !== undefined, 'it may still go through');
      await open.settle();
    };
    const checkAgain = async () => {
      state.slow = false;
      network.land();
      open.lineButton().onClick();
      await open.until(() => open.text().includes(words('wallet.confirmed')), 'it went through');
      await open.settle();
    };
    open.type(SEAL, YOU, '25', '09:00', '30', 'Merhaba');
    await late();
    assert.equal(open.fields(SEAL)[1].value, '25', 'until its end is known, what was written stays');
    await checkAgain();
    assert.deepEqual(open.fields(SEAL).map(({ value }) => value), ['', '', '09:00', '30', '']);
    open.press(SEAL);
    await open.settle();
    assert.deepEqual(state.landed, ['createClaimableBalance']);
    // What was written since then is another envelope: it stays.
    open.type(SEAL, YOU, '30');
    await late();
    open.type(SEAL, YOU, '31');
    await checkAgain();
    assert.equal(open.fields(SEAL)[1].value, '31');
  });
});

test('an envelope whose opening was told late stands there opened, with its amount and its note', async () => {
  await onPage(async (open, state, _, network) => {
    const opened = () => open.text().split('\n').filter((line) => line === words('gift.openedStatus')).length;
    state.slow = true;
    open.press(words('gift.openAction'));
    await open.until(() => open.lineButton() !== undefined, 'it may still go through');
    assert.equal(opened(), 0);
    network.land();
    open.lineButton().onClick();
    await open.until(() => open.text().includes(words('wallet.confirmed')), 'it went through');
    await open.settle();
    assert.equal(opened(), 1);
    assert.ok(open.text().includes('İyi ki doğdun'));
  });
});

test('told in another tab that it went through, an envelope leaves the form of this one too', async () => {
  await onPage(async (open, state, tabs, network) => {
    const here = globalThis.window;
    state.slow = true;
    open.type(SEAL, YOU, '25');
    open.press(SEAL);
    await open.until(() => open.lineButton() !== undefined, 'it may still go through');
    await open.settle();
    const other = await connected(tabs, element, 'gift.sealAction');
    state.slow = false;
    network.land();
    other.lineButton().onClick();
    await other.until(() => other.text().includes(words('wallet.confirmed')), 'the other tab is told');
    await other.settle();
    globalThis.window = here;
    await open.settle();
    assert.deepEqual(open.fields(SEAL).map(({ value }) => value), ['', '', '09:00', '30', '']);
    open.press(SEAL);
    await open.settle();
    assert.deepEqual(state.landed, ['createClaimableBalance']);
  });
});

test('told in another tab that it did not go through, an envelope stays in the form of this one', async () => {
  await onPage(async (open, state, tabs) => {
    const here = globalThis.window;
    state.slow = true;
    // Two of 15 for the same wallet wait already: they are not this one.
    open.type(SEAL, YOU, '15');
    open.press(SEAL);
    await open.until(() => open.lineButton() !== undefined, 'it may still go through');
    await open.settle();
    const other = await connected(tabs, element, 'gift.sealAction');
    state.closeTime = Math.floor(Date.now() / 1000) + DAY;
    state.oldestCloseTime = 1;
    other.lineButton().onClick();
    await other.until(() => other.text().includes(words('error.stellarExpired')), 'the other tab is told');
    await other.settle();
    globalThis.window = here;
    await open.settle();
    assert.equal(open.fields(SEAL)[1].value, '15');
    assert.equal(open.button(SEAL).disabled, false);
  });
});

test('inside Tellop’s preview the form says where to open the app, in place of a button', () => {
  const desk = { busy: false, onBusy() {}, holds: () => false, wentThrough: () => false, onChanged() {} };
  const form = createElement(WriteForm, { desk, draft: EMPTY_DRAFT, held: null, locale: 'en', now: 1_800_000_000, onDraft() {}, onSealed() {}, onStart() {}, sent: [], wallet: { kind: 'preview' } });
  const open = openPage(form);
  try {
    assert.ok(open.text().includes(words('error.stellarOpenInBrowser')));
    assert.equal(open.button(SEAL), undefined);
  } finally {
    leaveAll();
  }
});

test('a wallet with no test XLM can open nothing yet, and is told what to do first', async () => {
  await onPage(
    async (open) => {
      assert.equal(open.button(words('gift.openAction')).disabled, true);
      assert.ok(open.text().includes(words('gift.fundToOpen')));
      assert.equal(open.button(SEAL).disabled, true);
      assert.ok(open.text().includes(words('gift.fundToSeal')));
    },
    { holds: () => 0 },
  );
});

test('lists that cannot be read say why, and never that there is nothing', async () => {
  let down = true;
  await onPage(
    async (open) => {
      assert.ok(open.text().includes(words('error.stellarBusy')));
      assert.ok(!open.text().includes(words('gift.noneForYou')));
      down = false;
      open.press(words('wallet.tryAgain'));
      await open.until(() => open.button(words('gift.openAction')) !== undefined, 'the envelopes are there');
      down = true;
      open.press(words('gift.lookAgain'));
      await open.settle();
      assert.ok(open.text().includes(words('error.stellarBusy')), 'a later miss is told');
      assert.ok(open.button(words('gift.openAction')) !== undefined, 'and what was read before stays');
    },
    { read: (url, state) => (down && url.pathname.endsWith('/claimable_balances') ? Response.json({}, { status: 429 }) : read(url, state)) },
  );
});
