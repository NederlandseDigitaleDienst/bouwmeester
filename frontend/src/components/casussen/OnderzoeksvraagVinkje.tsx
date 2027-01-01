import { Vinkje } from '@/components/common/Vinkje';

/**
 * Het vinkje "Dit is geen onderzoeksvraag". Onderzoeksvragen zijn leidend:
 * wat je aanmaakt is er een, tenzij je dit aanvinkt. `checked` betekent dus
 * "is een onderzoeksvraag", en het vinkje toont het omgekeerde. Eén plek,
 * zodat aanmaken in de backlog, aanmaken in de casus en het potloodje
 * hetzelfde vragen.
 */
export function OnderzoeksvraagVinkje({
  checked,
  onChange,
}: {
  /** Is het een onderzoeksvraag. */
  checked: boolean;
  /** Krijgt terug of het een onderzoeksvraag is, niet de stand van het vinkje. */
  onChange: (isVraag: boolean) => void;
}) {
  return <Vinkje label="Dit is geen onderzoeksvraag" checked={!checked} onChange={(aan) => onChange(!aan)} />;
}
