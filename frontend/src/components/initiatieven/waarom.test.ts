import { expect, it } from 'vitest';
import type { OnderwerpKort } from '@/api/initiatiefBeleid';
import { NodeType } from '@/types';
import { doelTekst, waaromTekst } from './waarom';

const n = (titel: string): OnderwerpKort => ({ id: titel, titel, node_type: NodeType.DOEL });

it('says why a Kamerstuk is there', () => {
  expect(waaromTekst({ past_bij: [n('Portaal')], termen: [] })).toEqual(['Past bij Portaal']);
  expect(waaromTekst({ past_bij: [], termen: ['MOZa', 'berichtenbox'] })).toEqual(['Gevonden op ‘MOZa’ en ‘berichtenbox’']);
  expect(waaromTekst({ past_bij: [], termen: [] })).toEqual([]);
});

it('names one goal and counts the rest', () => {
  const met = (...doelen: string[]) => doelTekst({ ...n('x'), doelen: doelen.map(n) });
  expect(met()).toBeNull();
  expect(met('A')).toBe('Doel: A');
  expect(met('A', 'B')).toBe('Doel: A en 1 ander');
  expect(met('A', 'B', 'C')).toBe('Doel: A en 2 andere');
});
