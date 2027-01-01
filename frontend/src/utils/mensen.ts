import type { Smoelenboek, SmoelenboekPersoon } from '@/api/smoelenboek';
import { functieVan, type OrganisatieEenheidPersonenGroup, type Person } from '@/types';
import { dienstverbandTekst } from '@/utils/dienstverband';

/** Someone in the view Mensen, whether the circle or the list of everyone names them. */
export interface Mens {
  person: Pick<Person, 'id' | 'naam'> & Partial<Omit<Person, 'functie'>>;
  functie?: string;
  /** Under the name: where they work, what on and for whom. Empty ones are left out. */
  regels: string[];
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

/** An eenheid and everything below it, like the tree counts. */
export function metOnderliggende(eenheden: Smoelenboek['eenheden'], id: string): Set<string> {
  const ids = new Set([id]);
  let size = 0;
  while (size !== ids.size) {
    size = ids.size;
    for (const e of eenheden) if (e.parent_id && ids.has(e.parent_id)) ids.add(e.id);
  }
  return ids;
}

/**
 * The circle with the people of the other organisations someone belongs to.
 * They have no photo here: who sees that is decided by the circle alone.
 */
export function metOrganisaties(data: Smoelenboek, groepen: OrganisatieEenheidPersonenGroup[]): Smoelenboek {
  const eenheden = new Map(data.eenheden.map((e) => [e.id, e]));
  const personen = new Map(data.personen.map((p) => [p.id, p]));
  const inKring = new Set(eenheden.keys());
  const neem = (groep: OrganisatieEenheidPersonenGroup, organisatie: string) => {
    const { id, naam, type, parent_id } = groep.eenheid;
    // The circle already tells who is in an eenheid of its own.
    if (!inKring.has(id)) {
      eenheden.set(id, { id, naam, type, parent_id: parent_id ?? null });
      for (const p of groep.personen) {
        if (p.is_agent) continue;
        const dienstverband = p.dienstverband ?? 'in_dienst';
        const werkgever = p.werkgever_naam ?? null;
        const plaatsing = { eenheid_id: id, dienstverband, werkgever, functietitel: p.functietitel ?? null };
        const bekend = personen.get(p.id);
        personen.set(p.id, bekend
          ? { ...bekend, plaatsingen: [...bekend.plaatsingen.filter((pl) => pl.eenheid_id !== id), plaatsing] }
          : {
              id: p.id,
              naam: p.naam,
              functie: p.functie ?? null,
              foto_versie: null,
              werkgever: werkgever ?? (dienstverband === 'in_dienst' ? organisatie : null),
              plaatsingen: [plaatsing],
              samenwerkingsverbanden: [],
            });
      }
    }
    for (const kind of groep.children) neem(kind, organisatie);
  };
  for (const groep of groepen) neem(groep, groep.eenheid.afkorting || groep.eenheid.naam);
  return {
    ...data,
    eenheden: [...eenheden.values()],
    personen: [...personen.values()].sort((a, b) => a.naam.localeCompare(b.naam, 'nl')),
  };
}

export interface KringFilters {
  eenheid: string;
  samenwerking: string;
  werkgever: string;
}

/** The people of a circle that the filters leave. */
export function mensenVanKring(data: Smoelenboek, { eenheid, samenwerking, werkgever }: KringFilters): Mens[] {
  const namen = new Map([...data.eenheden, ...data.samenwerkingsverbanden].map((e) => [e.id, e.naam]));
  const onder = eenheid ? metOnderliggende(data.eenheden, eenheid) : null;
  // Said of everyone, the same employer says nothing.
  const meerdereWerkgevers = new Set(data.personen.map((p) => p.werkgever)).size > 1;
  const past = (p: SmoelenboekPersoon) =>
    (!onder || p.plaatsingen.some((pl) => onder.has(pl.eenheid_id))) &&
    (!samenwerking || p.samenwerkingsverbanden.some((s) => s.id === samenwerking)) &&
    (!werkgever || p.werkgever === werkgever);

  return data.personen.filter(past).map((p) => {
    const plaatsing = p.plaatsingen[0];
    const functie = functieVan({ functie: p.functie ?? undefined, functietitel: plaatsing?.functietitel });
    const dienst =
      plaatsing && plaatsing.dienstverband !== 'in_dienst'
        ? dienstverbandTekst(plaatsing.dienstverband, plaatsing.werkgever)
        : meerdereWerkgevers && p.werkgever;
    return {
      person: { id: p.id, naam: p.naam, is_agent: false },
      functie,
      regels: gevuld([
        plaatsing && namen.get(plaatsing.eenheid_id),
        p.samenwerkingsverbanden.flatMap((s) => namen.get(s.id) ?? []).join(', '),
        dienst || null,
      ]),
      zoektekst: gevuld([p.naam, functie]).join('\n').toLowerCase(),
    };
  });
}

/** One person from the list of everyone. */
export function mensVanPersoon(person: Person): Mens {
  const functie = functieVan(person);
  const adres = person.default_email || person.email;
  return {
    person,
    functie,
    regels: gevuld([adres]),
    zoektekst: gevuld([
      person.naam,
      functie,
      person.functie,
      adres,
      person.email,
      ...(person.emails ?? []).map((e) => e.email),
      person.default_phone,
      person.description,
    ])
      .join('\n')
      .toLowerCase(),
  };
}

export const zoekMensen = (mensen: Mens[], zoek: string): Mens[] => {
  const q = zoek.trim().toLowerCase();
  return q ? mensen.filter((m) => m.zoektekst.includes(q)) : mensen;
};
