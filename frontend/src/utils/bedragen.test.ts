import { expect, it } from 'vitest';
import { opdrachtTotalen, somBedragen, wijzigingTekst } from './bedragen';
import { formatCurrency } from './format';

it('adds up amounts that the API sends as strings', () => {
  expect(somBedragen(['19000000.00', '45000000.00', null, undefined, 5])).toBe(64000005);
});

it('adds up in cents, without the rest of a float', () => {
  expect(somBedragen(['0.10', '0.20'])).toBe(0.3);
});

it('leaves out the budget of a cancelled opdracht but not what was spent', () => {
  expect(
    opdrachtTotalen([
      { status: 'actief', budget: '100.00', gerealiseerd: '40.00' },
      { status: 'geannuleerd', budget: '500.00', gerealiseerd: '30.00' },
    ]),
  ).toEqual({ budget: 100, gerealiseerd: 70, geannuleerdBudget: 500 });
});

it('shows cents when there are any, so rows and total agree', () => {
  expect(formatCurrency('100.00')).toBe('€\u00A0100');
  expect(formatCurrency('100.50')).toBe('€\u00A0100,50');
  expect(formatCurrency(null)).toBe('-');
  expect(formatCurrency(0)).toBe('€\u00A00');
});

it('describes a change with the old and the new value', () => {
  expect(
    wijzigingTekst({ budget: ['100.00', '120.50'], gerealiseerd: ['5.00', null], status: ['actief', 'geannuleerd'], begrotingsjaar: [null, '2027'] }),
  ).toEqual([
    'Budget van €\u00A0100 naar €\u00A0120,50',
    'Gerealiseerd van €\u00A05 naar leeg',
    'Status van Actief naar Geannuleerd',
    'Begrotingsjaar 2027',
  ]);
});
