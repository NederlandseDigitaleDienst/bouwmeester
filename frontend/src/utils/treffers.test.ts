import { describe, expect, it } from 'vitest';
import { treffers } from './treffers';

const EENHEDEN = [
  { naam: 'Commissie genetische modificatie', afkorting: 'COGEM', type: 'Overig' },
  { naam: 'Omgevingsdienst IJmond', afkorting: 'ODIJ', type: 'Overig' },
  { naam: 'Rijksorganisatie voor Ontwikkeling, Digitalisering en Innovatie', afkorting: 'ODI', type: 'Agentschap' },
  { naam: 'Regiodirectie België', afkorting: null, type: 'Directie' },
];
const zoek = (q: string) =>
  treffers(EENHEDEN, q, (e) => ({ naam: e.naam, aliases: e.afkorting, rest: e.type })).map((e) => e.afkorting ?? e.naam);

describe('treffers', () => {
  it('puts an exact afkorting first, then what starts with it, then the rest', () => {
    expect(zoek('odi')).toEqual(['ODI', 'ODIJ', 'COGEM', 'Regiodirectie België']);
  });

  it('ignores accents and spaces around it, and looks at the rest last', () => {
    expect(zoek(' belgie ')).toEqual(['Regiodirectie België']);
    expect(zoek('agentschap')).toEqual(['ODI']);
  });

  it('keeps everything without a search and nothing without a match', () => {
    expect(zoek('')).toHaveLength(4);
    expect(zoek('xyz')).toEqual([]);
  });
});
