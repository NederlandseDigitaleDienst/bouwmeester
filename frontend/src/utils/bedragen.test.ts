import { expect, it } from 'vitest';
import { somBedragen } from './bedragen';

it('adds amounts that arrive as strings instead of joining them', () => {
  expect(somBedragen(['19000000.00', '45000000.00', null, undefined, 5])).toBe(64000005);
});
