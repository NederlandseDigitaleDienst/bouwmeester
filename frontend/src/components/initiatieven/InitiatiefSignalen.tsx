import type { InitiatiefDetail } from '@/types';
import { DebatAankondigingenSection } from '@/components/debatten/DebatAankondigingenSection';
import { MattermostChannelsSection } from '@/components/mattermost/MattermostChannelsSection';
import { AbonnementenSection } from '@/components/parlementair/AbonnementenSection';
import { SignaalcontextSection } from '@/components/parlementair/SignaalcontextSection';

/**
 * De "Signalen"-tab: wat er van buiten binnenkomt.
 *
 * De volgorde volgt het proces: je volgt zoektermen, een oordeel bepaalt
 * wat daarvan de moeite waard is, en wat overblijft gaat naar een kanaal.
 * Eerder stonden de kanalen bovenaan, omdat de ene sectie de andere
 * uitlegt; het gevolg was dat je eerst las waar iets heen gaat en pas
 * daarna wat er heen gaat.
 *
 * De kanalenkaart houdt zijn eigen naam en zakt naar onderen. "Bezorging"
 * zou hier passend lijken, maar die kaart draagt ook de schakelaars voor
 * leads en de stand-up, en die hebben met signalen niets
 * te maken. Een kop die twee derde van zijn inhoud niet dekt is
 * misleidender dan een saaie kop.
 *
 * Debates sit between the two: they are not something a search term
 * found but something a person picked, and they go to the same channels.
 */
export function InitiatiefSignalen({ initiatief }: { initiatief: InitiatiefDetail }) {
  const canEdit = initiatief.access_level === 'eigenaar' || initiatief.access_level === 'contributor';
  return (
    <nldd-container gap="32" sm-gap="24">
      <AbonnementenSection initiatiefId={initiatief.id} />
      <SignaalcontextSection initiatiefId={initiatief.id} />
      <DebatAankondigingenSection initiatiefId={initiatief.id} canEdit={canEdit} />
      <MattermostChannelsSection scope={{ type: 'initiatief', id: initiatief.id }} kanBeheren={canEdit} />
    </nldd-container>
  );
}
