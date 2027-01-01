import { describe, expect, it } from 'vitest';
import type { Smoelenboek, SmoelenboekPersoon } from '@/api/smoelenboek';
import type { OrganisatieEenheidPersonenGroup, Person } from '@/types';
import { mensenVanKring, mensVanPersoon, metOrganisaties, zoekMensen } from './mensen';

const persoon = (id: string, eenheid: string, extra: Partial<SmoelenboekPersoon> = {}): SmoelenboekPersoon => ({
  id,
  naam: `Persoon ${id}`,
  functie: null,
  foto_versie: null,
  werkgever: 'Ministerie X',
  plaatsingen: [{ eenheid_id: eenheid, dienstverband: 'in_dienst', werkgever: null, functietitel: 'Jurist' }],
  samenwerkingsverbanden: [],
  ...extra,
});
const boek = (personen: SmoelenboekPersoon[]): Smoelenboek => ({
  kringen: [],
  kring: null,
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
        { id: 'z', naam: 'Persoon z', dienstverband: 'in_dienst' },
        { id: 'bot', naam: 'Bot', is_agent: true },
      ])]),
    ]);
    expect(data.personen.map((p) => p.id)).toEqual(['a', 'z']);
    expect(data.personen[0].plaatsingen.map((p) => p.eenheid_id)).toEqual(['team', 'gilde']);
    expect(data.personen[1].werkgever).toBe('ODI');
    expect(ids(mensenVanKring(data, { ...alles, eenheid: 'odi' }))).toEqual(['a', 'z']);
  });
});

describe('mensenVanKring', () => {
  it('takes everything below the chosen eenheid along', () => {
    const data = boek([persoon('a', 'team'), persoon('b', 'directie'), persoon('c', 'ander')]);
    expect(ids(mensenVanKring(data, { ...alles, eenheid: 'directie' }))).toEqual(['a', 'b']);
    expect(ids(mensenVanKring(data, { ...alles, eenheid: 'team' }))).toEqual(['a']);
  });

  it('names the employer only where they differ', () => {
    expect(mensenVanKring(boek([persoon('a', 'team')]), alles)[0].regels).toEqual(['Team']);
    const twee = boek([persoon('a', 'team'), persoon('b', 'team', { werkgever: 'Bureau Y', samenwerkingsverbanden: [{ id: 's', rol: null }] })]);
    expect(mensenVanKring(twee, alles)[1].regels).toEqual(['Team', 'Programma', 'Bureau Y']);
    expect(ids(mensenVanKring(twee, { ...alles, werkgever: 'Bureau Y' }))).toEqual(['b']);
    expect(ids(mensenVanKring(twee, { ...alles, samenwerking: 's' }))).toEqual(['b']);
  });
});

describe('zoekMensen', () => {
  it('finds someone by name, function or address', () => {
    const mensen = [
      ...mensenVanKring(boek([persoon('a', 'team')]), alles),
      mensVanPersoon({ id: 'z', naam: 'Iemand', emails: [{ email: 'iemand@voorbeeld.example' }] } as Person),
    ];
    expect(ids(zoekMensen(mensen, ' JURIST '))).toEqual(['a']);
    expect(ids(zoekMensen(mensen, 'voorbeeld'))).toEqual(['z']);
    expect(ids(zoekMensen(mensen, ''))).toEqual(['a', 'z']);
  });
});
