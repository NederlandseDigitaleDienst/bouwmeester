import { formatOrganisatieType, type OrganisatieEenheid } from '@/types';

/**
 * The name of an eenheid where nothing around it says what it is a part of:
 * "Kwartiermakersteam · NLDD". In the tree, or in the window of the eenheid
 * itself, the name alone is enough.
 */
export const eenheidNaam = (naam: string, onderdeelVan?: string | null) => (onderdeelVan ? `${naam} · ${onderdeelVan}` : naam);

/** An eenheid in a list to choose from, the same in every form and filter. */
export const eenheidOptie = (e: Pick<OrganisatieEenheid, 'id' | 'naam' | 'type' | 'afkorting' | 'onderdeel_van'>) => ({
  value: e.id,
  label: eenheidNaam(e.naam, e.onderdeel_van),
  description: formatOrganisatieType(e.type),
  // Found by it too, without showing it.
  aliases: e.afkorting,
});
