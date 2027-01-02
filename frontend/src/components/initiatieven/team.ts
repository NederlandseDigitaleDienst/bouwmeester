import type { InitiatiefDetail, InitiatiefPersoon } from '@/types';

/** Iemand die het initiatief kan zien, met de rol die telt. */
export interface TeamLid {
  id: string;
  naam: string;
  persoon: Pick<InitiatiefPersoon, 'id' | 'naam'> & Partial<InitiatiefPersoon>;
  /** De hoogste van de eigen rol en die van de eenheden. */
  rol: string;
  /** De rol die iemand zelf kreeg; leeg als iemand er alleen via een eenheid bij hoort. */
  eigenRol?: string;
  /** Namen van de gekoppelde eenheden waar iemand in werkt. */
  via: string[];
}

const RANG = ['eigenaar', 'contributor', 'viewer'];
const rang = (rol: string) => (RANG.includes(rol) ? RANG.indexOf(rol) : RANG.length);

/**
 * Iedereen in het team één keer: eigenaren eerst, dan op naam. Een lid dat de
 * API niet als persoon teruggeeft (niet meer actief) staat er wel bij, anders
 * kan niemand diens rol weghalen.
 */
export function teamVan(initiatief: Pick<InitiatiefDetail, 'members' | 'eenheden'>, personen: InitiatiefPersoon[]): TeamLid[] {
  const eenheidRol = new Map(initiatief.eenheden.map((e) => [e.eenheid_naam, e.rol]));
  const leden = new Map(initiatief.members.map((m) => [m.person_id, m]));
  const bekend = new Map(personen.map((p) => [p.id, p]));
  const lid = (id: string, naam: string): TeamLid => {
    const persoon = bekend.get(id) ?? { id, naam };
    const via = bekend.get(id)?.via_eenheden ?? [];
    const eigenRol = leden.get(id)?.rol;
    const [rol = 'contributor'] = [eigenRol, ...via.map((e) => eenheidRol.get(e))]
      .filter((r): r is string => !!r)
      .sort((a, b) => rang(a) - rang(b));
    return { id, naam, persoon, rol, eigenRol, via };
  };
  return [
    ...initiatief.members.map((m) => lid(m.person_id, m.person_naam)),
    ...personen.filter((p) => !leden.has(p.id) && !p.is_agent).map((p) => lid(p.id, p.naam)),
  ].sort((a, b) => rang(a.rol) - rang(b.rol) || a.naam.localeCompare(b.naam, 'nl'));
}
