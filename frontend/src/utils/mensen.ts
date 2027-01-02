import type { Smoelenboek, SmoelenboekPersoon } from '@/api/smoelenboek';
import { functieVan, type OrganisatieEenheidPersonenGroup, type Person, type Plaatsing, type Werkgever } from '@/types';
import { werktHierTekst } from '@/utils/dienstverband';
import { eenheidNaam } from '@/utils/eenheid';

/** Who the view Mensen chooses from, the same whether it is the circle, one eenheid or everyone. */
export interface Boek extends Pick<Smoelenboek, 'eenheden' | 'samenwerkingsverbanden'> {
  personen: BoekPersoon[];
}
type BoekPersoon = Pick<SmoelenboekPersoon, 'id' | 'naam' | 'functie' | 'plaatsingen' | 'samenwerkingsverbanden'> & {
  /** With addresses and the like, where the list knows them. */
  persoon?: Person;
};
export const LEEG_BOEK: Boek = { eenheden: [], samenwerkingsverbanden: [], personen: [] };

/** Someone as the list and the faces show them. */
export interface Mens {
  person: Pick<Person, 'id' | 'naam'> & Partial<Omit<Person, 'functie'>>;
  functie?: string;
  /** Under the name: where they work, what on and how. Empty ones are left out. */
  regels: string[];
  /** How they work there when someone else employs them, also in `regels`: "Op opdracht". */
  werktHier?: string;
  /** Who employs them; more than one only for who works in several places. */
  werkgevers: Werkgever[];
  /** Everything a search goes through, in small letters. */
  zoektekst: string;
}

const gevuld = (teksten: (string | null | undefined)[]) => teksten.filter((t): t is string => !!t);

/** Everyone in an eenheid and below it. Someone in two teams is there once. */
export function everyoneIn(group: OrganisatieEenheidPersonenGroup): Map<string, Person> {
  const people = new Map<string, Person>(group.personen.map((p) => [p.id, p]));
  for (const child of group.children) everyoneIn(child).forEach((p, id) => people.set(id, p));
  return people;
}

/** Every place in an eenheid and below it with who employs that person, for the summary. */
export const plekkenIn = (group: OrganisatieEenheidPersonenGroup): { id: string; werkgevers: Werkgever[] }[] => [
  ...group.personen.filter((p) => !p.is_agent).map((p) => ({ id: p.id, werkgevers: p.in_dienst_bij ? [p.in_dienst_bij] : [] })),
  ...group.children.flatMap(plekkenIn),
];

/** An eenheid and everything below it, like the tree counts. */
export function metOnderliggende(eenheden: { id: string; parent_id?: string | null }[], id: string): Set<string> {
  const ids = new Set([id]);
  let size = 0;
  while (size !== ids.size) {
    size = ids.size;
    for (const e of eenheden) if (e.parent_id && ids.has(e.parent_id)) ids.add(e.id);
  }
  return ids;
}

/** What someone is called in one eenheid: the title there, and else what they do in general. */
export const functieHier = (p: { functie?: string | null; functietitel?: string | null }) =>
  functieVan(p.functietitel ? { functietitel: p.functietitel } : { functie: p.functie ?? undefined });

const opNaam = (personen: Iterable<BoekPersoon>) => [...personen].sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));

/**
 * The circle with the people of the other organisations someone belongs to.
 * They have no photo here: who sees that is decided by the circle alone.
 */
export function metOrganisaties(data: Boek, groepen: OrganisatieEenheidPersonenGroup[]): Boek {
  const eenheden = new Map(data.eenheden.map((e) => [e.id, e]));
  const personen = new Map(data.personen.map((p) => [p.id, p]));
  const inKring = new Set(eenheden.keys());
  const neem = (groep: OrganisatieEenheidPersonenGroup) => {
    const { id, naam, type, parent_id, onderdeel_van } = groep.eenheid;
    // The circle already tells who is in an eenheid of its own.
    if (!inKring.has(id)) {
      eenheden.set(id, { id, naam, type, parent_id: parent_id ?? null, onderdeel_van });
      for (const p of groep.personen) {
        if (p.is_agent) continue;
        const plaatsing = {
          eenheid_id: id,
          dienstverband: p.dienstverband ?? 'in_dienst',
          in_dienst_bij: p.in_dienst_bij ?? null,
          functietitel: p.functietitel ?? null,
        };
        const bekend = personen.get(p.id) ?? { id: p.id, naam: p.naam, functie: p.functie ?? null, plaatsingen: [], samenwerkingsverbanden: [], persoon: p };
        personen.set(p.id, { ...bekend, plaatsingen: [...bekend.plaatsingen.filter((pl) => pl.eenheid_id !== id), plaatsing] });
      }
    }
    groep.children.forEach(neem);
  };
  groepen.forEach(neem);
  return { ...data, eenheden: [...eenheden.values()], personen: opNaam(personen.values()) };
}

/** Everyone in the government, with where they work. */
export function boekVanIedereen(mensen: Person[], plaatsingen: Plaatsing[]): Boek {
  const perPersoon = new Map<string, Plaatsing[]>();
  for (const p of plaatsingen) perPersoon.set(p.person_id, [...(perPersoon.get(p.person_id) ?? []), p]);
  const eenheden = new Map(plaatsingen.map((p) => [p.eenheid_id, p]));
  return {
    eenheden: [...eenheden]
      .map(([id, p]) => ({ id, naam: p.eenheid_naam, type: '', parent_id: null, onderdeel_van: p.onderdeel_van }))
      .sort((a, b) => a.naam.localeCompare(b.naam, 'nl')),
    samenwerkingsverbanden: [],
    // Agents at the end: no people, but this is where to find them.
    personen: [...mensen].sort((a, b) => Number(a.is_agent) - Number(b.is_agent)).map((persoon) => ({
      id: persoon.id,
      naam: persoon.naam,
      functie: persoon.functie ?? null,
      plaatsingen: perPersoon.get(persoon.id) ?? [],
      samenwerkingsverbanden: [],
      persoon,
    })),
  };
}

export interface MensenFilters {
  eenheid: string;
  samenwerking: string;
  /** The id of who employs them. */
  werkgever: string;
}

/** The people of a book that the filters leave. */
export function mensenUit(data: Boek, { eenheid, samenwerking, werkgever }: MensenFilters): Mens[] {
  const namen = new Map([
    ...data.eenheden.map((e) => [e.id, eenheidNaam(e.naam, e.onderdeel_van)] as const),
    ...data.samenwerkingsverbanden.map((s) => [s.id, s.naam] as const),
  ]);
  const onder = eenheid ? metOnderliggende(data.eenheden, eenheid) : null;

  return data.personen.flatMap((p) => {
    // Within an eenheid only what someone does there counts, not their other places.
    const plekken = onder ? p.plaatsingen.filter((pl) => onder.has(pl.eenheid_id)) : p.plaatsingen;
    if (onder && plekken.length === 0) return [];
    if (samenwerking && !p.samenwerkingsverbanden.some((s) => s.id === samenwerking)) return [];
    const werkgevers = [...new Map(plekken.flatMap((pl) => (pl.in_dienst_bij ? [[pl.in_dienst_bij.id, pl.in_dienst_bij] as const] : []))).values()];
    if (werkgever && !werkgevers.some((w) => w.id === werkgever)) return [];

    const functietitel = plekken.find((pl) => pl.functietitel)?.functietitel;
    const functie = onder ? functieHier({ functie: p.functie, functietitel }) : functieVan({ functie: p.functie ?? undefined, functietitel });
    const adres = p.persoon?.default_email || p.persoon?.email;
    const waar = gevuld([
      plekken.flatMap((pl) => namen.get(pl.eenheid_id) ?? []).join(', '),
      p.samenwerkingsverbanden.flatMap((s) => namen.get(s.id) ?? []).join(', '),
    ]);
    const werktHier = [...new Set(gevuld(plekken.map((pl) => werktHierTekst(pl.dienstverband, pl.in_dienst_bij))))].join(', ') || undefined;
    return [{
      person: p.persoon ?? { id: p.id, naam: p.naam, is_agent: false },
      functie,
      regels: waar.length > 0
        ? gevuld([...waar, werktHier])
        : gevuld([adres]),
      werktHier,
      werkgevers,
      zoektekst: gevuld([
        p.naam,
        functie,
        p.functie,
        adres,
        p.persoon?.email,
        ...(p.persoon?.emails ?? []).map((e) => e.email),
        p.persoon?.default_phone,
        p.persoon?.description,
      ]).join('\n').toLowerCase(),
    }];
  });
}

/** The employers of a book, for the filter. */
export const werkgeversIn = (data: Boek): Werkgever[] =>
  [...new Map(data.personen.flatMap((p) => p.plaatsingen.flatMap((pl) => (pl.in_dienst_bij ? [[pl.in_dienst_bij.id, pl.in_dienst_bij] as const] : [])))).values()]
    .sort((a, b) => a.kort.localeCompare(b.kort, 'nl'));

export const zoekMensen = (mensen: Mens[], zoek: string): Mens[] => {
  const q = zoek.trim().toLowerCase();
  return q ? mensen.filter((m) => m.zoektekst.includes(q)) : mensen;
};
