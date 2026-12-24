import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';

import { GiftArea } from './gift-area.tsx';

/**
 * Gift Envelope's only page. The app has no contract: `lib/stellar/gift.ts`
 * uses a step that is built into Stellar, so there is nothing to publish and
 * the page works as soon as a wallet is connected. This server code reaches no
 * network and saves nothing.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page has
 * really drawn. Keep it on the outermost element.
 */
export const dynamic = 'force-dynamic';

export default function Page() {
  const locale = getLocale();
  return (
    <main className="gift-page" data-tellop-app-marker="ok">
      <GiftArea locale={locale}>
        <header className="gift-masthead">
          <h1>{t('app.title', locale)}</h1>
          <p className="gift-tagline">{t('app.tagline', locale)}</p>
          <Badge className="gift-network" variant="outline">
            {t('stellar.testNetwork', locale)}
          </Badge>
        </header>
      </GiftArea>

      <footer className="gift-know">
        <h2 className="gift-heading">{t('gift.knowTitle', locale)}</h2>
        <ul>
          <li>{t('gift.knowPublic', locale)}</li>
          <li>{t('gift.knowAddress', locale)}</li>
          <li>{t('gift.knowNetwork', locale)}</li>
          <li>{t('gift.knowCleared', locale)}</li>
        </ul>
        <p>{t('stellar.testMoneyApp', locale)}</p>
      </footer>
    </main>
  );
}
