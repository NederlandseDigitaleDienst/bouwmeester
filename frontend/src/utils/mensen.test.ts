import { describe, expect, it } from 'vitest';
import type { OrganisatieEenheidPersonenGroup, Person, Werkgever } from '@/types';
import { boekVanIedereen, mensenUit, metOrganisaties, werkgeversIn, zoekMensen, type Boek } from './mensen';

type Wie = Boek['personen'][number];
const werkgever = (kort: string): Werkgever => ({ id: kort.toLowerCase(), naam: `Organisatie ${kort}`, kort });
const plek = (eenheid: string, extra: Partial<Wie['plaatsingen'][number]> = {}) =>
  ({ eenheid_id: eenheid, dienstverband: 'in_dienst', in_dienst_bij: werkgever('X'), functietitel: null, ...extra });
const persoon = (id: string, eenheid: string, extra: Partial<Wie> = {}): Wie => ({
  id,
  naam: `Persoon ${id}`,
  functie: null,
  plaatsingen: [plek(eenheid, { functietitel: 'Jurist' })],
  samenwerkingsverbanden: [],
  ...extra,
});
const boek = (personen: Wie[]): Boek => ({
  eenheden: [
    { id: 'team', naam: 'Team', type: 'team', parent_id: 'afdeling' },
    { id: 'directie', naam: 'Directie', type: 'directie', parent_id: null },
    { id: 'afdeling', naam: 'Afdeling', type: 'afdeling', parent_id: 'directie' },
    { id: 'ander', naam: 'Ander', type: 'directie', parent_id: null },
  ],
  samenwerkingsverbanden: [{ id: 's', naam: 'Programma', type: 'programma' }],
  personen,
});
const alles = { eenheid: '', samenwerking: '', werkgever: '' };
const ids = (mensen: { person: { id: string } }[]) => mensen.map((m) => m.person.id);

describe('metOrganisaties', () => {
  const groep = (id: string, personen: Partial<Person>[], children: OrganisatieEenheidPersonenGroup[] = []) =>
    ({ eenheid: { id, naam: id, afkorting: id === 'odi' ? 'ODI' : null, type: 'team', parent_id: id === 'odi' ? null : 'odi' }, personen, children }) as OrganisatieEenheidPersonenGroup;

  it('neemt de mensen van mijn andere organisaties mee, ieder één keer en zonder agents', () => {
    const data = metOrganisaties(boek([persoon('a', 'team')]), [
      groep('odi', [], [groep('gilde', [
        { id: 'a', naam: 'Persoon a' },
        { id: 'z', naam: 'Persoon z', dienstverband: 'in_dienst', in_dienst_bij: werkgever('ODI') },
        { id: 'bot', naam: 'Bot', is_agent: true },
      ])]),
    ]);
    expect(data.personen.map((p) => p.id)).toEqual(['a', 'z']);
    expect(data.personen[0].plaatsingen.map((p) => p.eenheid_id)).toEqual(['team', 'gilde']);
    expect(mensenUit(data, alles)[1].werkgevers.map((w) => w.kort)).toEqual(['ODI']);
    expect(ids(mensenUit(data, { ...alles, eenheid: 'odi' }))).toEqual(['a', 'z']);
  });
});

describe('mensenUit', () => {
  it('takes everything below the chosen eenheid along', () => {
    const data = boek([persoon('a', 'team'), persoon('b', 'directie'), persoon('c', 'ander')]);
    expect(ids(mensenUit(data, { ...alles, eenheid: 'directie' }))).toEqual(['a', 'b']);
    expect(ids(mensenUit(data, { ...alles, eenheid: 'team' }))).toEqual(['a']);
  });

  it('names the organisation of a team behind it, in the circle and for everyone', () => {
    const data = boek([persoon('a', 'team')]);
    data.eenheden[0].onderdeel_van = 'ORG';
    expect(mensenUit(data, alles)[0].regels[0]).toBe('Team · ORG');

    const allen = boekVanIedereen(
      [{ id: 'a', naam: 'Persoon a' } as Person],
      [{ person_id: 'a', eenheid_naam: 'Team', onderdeel_van: 'ORG', ...plek('team') }],
    );
    expect(mensenUit(allen, alles)[0].regels[0]).toBe('Team · ORG');
  });

  it('says where someone works apart from who employs them', () => {
    const data = boek([
      persoon('a', 'team'),
      persoon('b', 'team', {
        plaatsingen: [plek('team', { dienstverband: 'op_opdracht', in_dienst_bij: werkgever('Y') })],
        samenwerkingsverbanden: [{ id: 's', rol: null }],
      }),
    ]);
    const [a, b] = mensenUit(data, alles);
    expect(a.regels).toEqual(['Team']);
    expect(a.werkgevers.map((w) => w.kort)).toEqual(['X']);
    expect(b.regels).toEqual(['Team', 'Programma', 'Op opdracht']);
    expect(b.werkgevers.map((w) => w.kort)).toEqual(['Y']);
    expect(werkgeversIn(data).map((w) => w.kort)).toEqual(['X', 'Y']);
    expect(ids(mensenUit(data, { ...alles, werkgever: 'y' }))).toEqual(['b']);
    expect(ids(mensenUit(data, { ...alles, samenwerking: 's' }))).toEqual(['b']);
  });

  it('within an eenheid only tells what someone does there', () => {
    const data = boek([persoon('a', 'team', { functie: 'adviseur', plaatsingen: [plek('ander', { in_dienst_bij: werkgever('Y') }), plek('team', { functietitel: 'Jurist' })] })]);
    const [mens] = mensenUit(data, { ...alles, eenheid: 'directie' });
    expect(mens).toMatchObject({ functie: 'Jurist', regels: ['Team'] });
    expect(mens.werkgevers.map((w) => w.kort)).toEqual(['X']);
    expect(mensenUit(data, alles)[0]).toMatchObject({ functie: 'Adviseur', regels: ['Ander, Team'] });
  });
});

describe('boekVanIedereen', () => {
  it('shows everyone the same way as my own organisations', () => {
    const data = boekVanIedereen(
      [{ id: 'a', naam: 'Persoon a', default_email: 'a@voorbeeld.example' }, { id: 'b', naam: 'Persoon b', default_email: 'b@voorbeeld.example' }] as Person[],
      [{ person_id: 'a', eenheid_id: 'team', eenheid_naam: 'Team', dienstverband: 'op_opdracht', in_dienst_bij: werkgever('Y'), functietitel: null }],
    );
    expect(mensenUit(data, alles).map((m) => m.regels)).toEqual([['Team', 'Op opdracht'], ['b@voorbeeld.example']]);
    expect(ids(mensenUit(data, { ...alles, werkgever: 'y' }))).toEqual(['a']);
  });
});

describe('zoekMensen', () => {
  it('finds someone by name, function or address', () => {
    const mensen = [
      ...mensenUit(boek([persoon('a', 'team')]), alles),
      ...mensenUit(boekVanIedereen([{ id: 'z', naam: 'Iemand', emails: [{ email: 'iemand@voorbeeld.example' }] } as Person], []), alles),
    ];
    expect(ids(zoekMensen(mensen, ' JURIST '))).toEqual(['a']);
    expect(ids(zoekMensen(mensen, 'voorbeeld'))).toEqual(['z']);
    expect(ids(zoekMensen(mensen, ''))).toEqual(['a', 'z']);
  });
});
