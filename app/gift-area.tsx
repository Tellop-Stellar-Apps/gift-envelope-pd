'use client';

/**
 * The working part of the page. It keeps what is written on the envelope, asks
 * the network about envelopes once a wallet is connected (and never before),
 * and lets one change run at a time.
 */

import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readEnvelopes } from '../lib/stellar/gift.ts';

import { EMPTY_DRAFT } from './gift-draft.ts';
import type { Draft } from './gift-draft.ts';
import { ForYou, SentByYou } from './gift-lists.tsx';
import { Stage, WriteForm } from './gift-write.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import type { ChangeDesk } from './use-change.ts';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

/** This computer's clock in seconds, for drawing only: no question goes out with it. `null` until the page is open, so the server draws no hour. */
function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const look = () => setNow(Math.floor(Date.now() / 1000));
    look();
    const clock = setInterval(look, 10_000);
    return () => clearInterval(clock);
  }, []);
  return now;
}

export function GiftArea({ locale, children }: { readonly locale: Locale; readonly children?: ReactNode }) {
  const now = useNow();
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [sealed, setSealed] = useState<Parameters<typeof Stage>[0]['sealed']>(null);
  const [busy, setBusy] = useState(false);
  const [balanceTurn, setBalanceTurn] = useState(0);
  /** Where the last change was started: the line about one that may still go through stands there. */
  const [place, setPlace] = useState<'form' | 'for-you' | 'sent'>('form');

  const address = wallet.kind === 'connected' ? wallet.address : null;
  /** How many pages of the lists are read. A stranger can fill the newest one, so a press reads on to older ones. */
  const pages = useRef(1);
  const [looking, setLooking] = useState(false);
  const { state, again } = useReading(address, () => readEnvelopes(address ?? '', pages.current));
  const lookFurther = async () => {
    const before = pages.current;
    pages.current = before * 2;
    setLooking(true);
    if ((await again()) === null) pages.current = before;
    setLooking(false);
  };
  const readAll = async () => {
    setBalanceTurn((turn) => turn + 1);
    await again();
  };
  const held = useHeldChange(address, () => void readAll());
  const heldAt = (here: typeof place) => (place === here ? <HeldChangeLine busy={busy} held={held} locale={locale} /> : null);
  const desk: ChangeDesk = { busy: busy || held.hash !== null, onBusy: setBusy, holds: held.holds, wentThrough: held.wentThrough, onChanged: readAll };

  return (
    <>
      <div className="gift-first">
        <section aria-label={t('gift.stageName', locale)} className="gift-stage">
          {children}
          <Stage draft={draft} locale={locale} now={now} sealed={sealed} />
        </section>
        <div className="gift-letter">
          <WalletCard locale={locale} onWallet={setWallet} readAgain={balanceTurn} />
          <WriteForm
            desk={desk}
            draft={draft}
            held={heldAt('form')}
            locale={locale}
            now={now}
            onDraft={setDraft}
            onSealed={setSealed}
            onStart={() => setPlace('form')}
            sent={state.kind === 'read' ? state.value.sent : []}
            wallet={wallet}
          />
        </div>
      </div>

      <div className="gift-lists">
        {state.kind === 'off' ? <p className="gift-lists-line">{t('gift.connectToSee', locale)}</p> : null}
        {state.kind === 'reading' ? (
          <p className="gift-lists-line" role="status">
            {t('gift.reading', locale)}
          </p>
        ) : null}
        {state.kind === 'problem' ? (
          <div className="gift-lists-line">
            <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine>
            <Button onClick={() => void again(true)} variant="outline">
              {t('wallet.tryAgain', locale)}
            </Button>
          </div>
        ) : null}
        {state.kind === 'read' && address !== null && now !== null ? (
          <>
            <ForYou
              desk={desk}
              envelopes={state.value.received}
              funded={!(wallet.kind === 'connected' && wallet.testMoney === BigInt(0))}
              held={heldAt('for-you')}
              locale={locale}
              more={state.value.more}
              now={now}
              onStart={() => setPlace('for-you')}
              wallet={address}
            />
            <SentByYou desk={desk} envelopes={state.value.sent} held={heldAt('sent')} locale={locale} more={state.value.more} now={now} onStart={() => setPlace('sent')} wallet={address} />
            <div className="gift-lists-foot">
              {state.missed === null ? null : <NoticeLine kind="refused">{problemWords(state.missed, locale)}</NoticeLine>}
              {state.value.others === 0 ? null : <p className="gift-quiet">{t('gift.others', locale, { count: String(state.value.others) })}</p>}
              {state.value.more ? (
                <>
                  <p className="gift-quiet">{t('gift.more', locale)}</p>
                  <Button disabled={desk.busy || looking} onClick={() => void lookFurther()} variant="outline">
                    {looking ? t('gift.reading', locale) : t('gift.lookFurther', locale)}
                  </Button>
                </>
              ) : null}
              <Button disabled={desk.busy} onClick={() => void readAll()} variant="outline">
                <RefreshCw aria-hidden="true" data-icon="inline-start" />
                {t('gift.lookAgain', locale)}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}
