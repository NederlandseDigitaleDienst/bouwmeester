import type { OrganisatieVoorstel } from '@/api/organisatieVoorstellen';
import { formatFunctie } from '@/types';
import { formatDateLong } from '@/utils/dates';
import { dienstverbandTekst, plaatsingWijzigingTekst } from '@/utils/dienstverband';

const opsomming = (namen: string[]) => new Intl.ListFormat('nl').format(namen);
const regel = (...delen: (string | null | undefined | false)[]) => delen.filter(Boolean).join('. ');

/**
 * What a proposal does, in words of our own: the title says what really happens,
 * the line under it what stays. The explanation of the agent stands apart.
 *
 * "Gaat weg" is only for who leaves. Someone who also stands in a team below the
 * eenheid stays with it, and only loses the second place.
 */
export function watVerandert(v: OrganisatieVoorstel): { titel: string; details: string } {
  const wie = v.person_naam;
  const eenheid = v.eenheid_naam ?? '';
  const onder = v.eenheid_onder && `${eenheid} valt onder ${v.eenheid_onder}`;
  const datum = v.datum ? formatDateLong(v.datum) : '';
  const namen = (...ligging: string[]) =>
    v.andere_plekken.filter((p) => ligging.length === 0 || ligging.includes(p.ligging)).map((p) => p.eenheid_naam);
  const zelfde = namen('zelfde').length > 0;
  const eronder = namen('eronder').length > 0;
  const anderen = v.andere_leidinggevenden;
  const overig = namen('eronder', 'erboven', 'elders');
  const blijft = overig.length > 0 && `Blijft in ${opsomming(overig)}`;

  switch (v.soort) {
    case 'plaatsing':
      return {
        titel: eronder ? `${wie} komt ook direct in ${eenheid} te staan` : `${wie} komt in ${eenheid}`,
        details: regel(
          `Vanaf ${datum}${v.eind_datum ? ` t/m ${formatDateLong(v.eind_datum)}` : ''}`,
          v.dienstverband && dienstverbandTekst(v.dienstverband, v.in_dienst_bij?.kort),
          v.functietitel && `Functie daar: ${v.functietitel}`,
          blijft && `${blijft.replace('Blijft', 'Blijft ook')}`,
          onder,
        ),
      };
    case 'plaatsing_wijzigen':
      return {
        titel: `De gegevens van ${wie} bij ${eenheid} veranderen`,
        details: regel(
          ...plaatsingWijzigingTekst(v.wijzigingen ?? {}),
          !v.wijzigingen?.eind_datum && `Blijft in ${eenheid}`,
        ),
      };
    case 'einde_plaatsing':
    case 'plaatsing_verwijderen': {
      const wanneer =
        v.soort === 'einde_plaatsing'
          ? `Laatste dag op die plek: ${datum}`
          : 'De plek verdwijnt ook uit de geschiedenis, alsof die er nooit was';
      if (zelfde) {
        return { titel: `${wie} staat nog maar één keer in ${eenheid}`, details: regel(`Blijft in ${eenheid}`, 'Alleen de dubbele plek vervalt', wanneer) };
      }
      if (eronder) {
        return {
          titel: `${wie} staat alleen nog in ${opsomming(overig)}`,
          details: regel(`Blijft bij ${eenheid}`, `De dubbele plek direct onder ${eenheid} vervalt`, wanneer),
        };
      }
      return {
        titel: v.soort === 'einde_plaatsing' ? `${wie} gaat weg uit ${eenheid}` : `De plek van ${wie} in ${eenheid} wordt verwijderd`,
        details: regel(blijft || 'Staat daarna in geen enkele eenheid meer', wanneer, onder),
      };
    }
    case 'functie':
      return {
        titel: v.functie ? `De functie van ${wie} wordt ${formatFunctie(v.functie)}` : `Bij ${wie} staat geen functie meer`,
        details: regel(v.person_functie ? `Nu: ${formatFunctie(v.person_functie)}` : 'Nu is er geen functie ingevuld', 'Plaatsingen en rechten blijven gelijk'),
      };
    case 'leidinggevende':
      return {
        titel: `${wie} gaat ${eenheid} leiden`,
        details: regel(
          `Vanaf ${datum}`,
          anderen.length > 0 ? `Naast ${opsomming(anderen)}, ${anderen.length > 1 ? 'die blijven' : 'die blijft'} dat ook` : 'Nu is er geen leidinggevende',
          onder,
        ),
      };
    case 'leidinggevende_weg':
      return {
        titel: `${wie} leidt ${eenheid} niet meer`,
        details: regel(`Vanaf ${datum}`, anderen.length > 0 ? `${opsomming(anderen)} ${anderen.length > 1 ? 'blijven' : 'blijft'} dat doen` : 'Daarna is er geen leidinggevende', zelfde && `Blijft wel in ${eenheid}`, onder),
      };
    case 'naam':
      return { titel: `De naam ${wie} wordt ${v.naam}`, details: 'Verder blijft alles gelijk' };
    case 'email_toevoegen':
      return {
        titel: `${wie} krijgt het adres ${v.email} erbij`,
        details: regel(
          v.op_toegangslijst
            ? 'Dit adres staat op de toegangslijst: wie ermee inlogt, kan meteen in dit profiel'
            : 'Dit adres staat niet op de toegangslijst en komt er ook niet op',
          'Andere adressen blijven',
        ),
      };
    case 'email_verwijderen':
      return {
        titel: `Het adres ${v.email} gaat weg bij ${wie}`,
        details: regel('De persoon zelf blijft', v.op_toegangslijst && 'Het adres blijft op de toegangslijst staan'),
      };
  }
}
