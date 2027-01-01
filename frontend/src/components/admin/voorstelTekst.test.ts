import { describe, expect, it } from 'vitest';
import type { OrganisatieVoorstel } from '@/api/organisatieVoorstellen';
import { watVerandert } from './voorstelTekst';

type Plekken = OrganisatieVoorstel['andere_plekken'];
const tekst = (over: Partial<OrganisatieVoorstel>, ...andere_plekken: Plekken) =>
  watVerandert({
    person_naam: 'Kim Verzonnen', eenheid_naam: 'Dienst Proef', eenheid_onder: null, datum: '2026-12-31',
    dienstverband: null, wijzigingen: null, andere_leidinggevenden: [], andere_plekken, ...over,
  } as OrganisatieVoorstel);
const team = { eenheid_naam: 'Team Basis', ligging: 'eronder' } as const;
const elders = { eenheid_naam: 'Bureau Y', ligging: 'elders' } as const;

describe('watVerandert', () => {
  it('zegt alleen van wie echt vertrekt dat die weggaat', () => {
    const einde = { soort: 'einde_plaatsing' } as const;
    expect(tekst(einde, team)).toEqual({
      titel: 'Kim Verzonnen staat alleen nog in Team Basis',
      details: 'Blijft bij Dienst Proef. De dubbele plek direct onder Dienst Proef vervalt. Laatste dag op die plek: 31 december 2026',
    });
    expect(tekst(einde, team, elders).titel).toBe('Kim Verzonnen staat alleen nog in Team Basis en Bureau Y');
    expect(tekst(einde, { eenheid_naam: 'Dienst Proef', ligging: 'zelfde' }).titel).toBe('Kim Verzonnen staat nog maar één keer in Dienst Proef');

    expect(tekst(einde, elders).titel).toBe('Kim Verzonnen gaat weg uit Dienst Proef');
    expect(tekst(einde, elders).details).toContain('Blijft in Bureau Y');
    expect(tekst(einde).details).toContain('Staat daarna in geen enkele eenheid meer');
  });

  it('doet dat ook bij een plek die wordt verwijderd', () => {
    expect(tekst({ soort: 'plaatsing_verwijderen' }, team).titel).toBe('Kim Verzonnen staat alleen nog in Team Basis');
    expect(tekst({ soort: 'plaatsing_verwijderen' }).titel).toBe('De plek van Kim Verzonnen in Dienst Proef wordt verwijderd');
  });

  it('noemt bij een nieuwe plek wat blijft', () => {
    expect(tekst({ soort: 'plaatsing' }, elders)).toEqual({
      titel: 'Kim Verzonnen komt in Dienst Proef',
      details: 'Vanaf 31 december 2026. Blijft ook in Bureau Y',
    });
    expect(tekst({ soort: 'plaatsing' }, team).titel).toBe('Kim Verzonnen komt ook direct in Dienst Proef te staan');
  });

  it('zegt wie er nog meer leidt en dat blijft doen', () => {
    const samen = { andere_leidinggevenden: ['Sam Bedacht', 'Noor Fictief'] };
    expect(tekst({ soort: 'leidinggevende', ...samen }).details).toContain('Naast Sam Bedacht en Noor Fictief, die blijven dat ook');
    expect(tekst({ soort: 'leidinggevende_weg', andere_leidinggevenden: ['Sam Bedacht'] }).details).toContain('Sam Bedacht blijft dat doen');
    expect(tekst({ soort: 'leidinggevende_weg' }).details).toContain('Daarna is er geen leidinggevende');
  });

  it('zegt bij andere gegevens dat iemand blijft', () => {
    expect(tekst({ soort: 'plaatsing_wijzigen', wijzigingen: { werkgever: [null, 'ODI'] } })).toEqual({
      titel: 'De gegevens van Kim Verzonnen bij Dienst Proef veranderen',
      details: 'In dienst bij: ODI. Blijft in Dienst Proef',
    });
  });
});
