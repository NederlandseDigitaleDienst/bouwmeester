import { expect, it } from 'vitest';
import { siteNaam } from './links';

it('names the site, without www', () => {
  expect(siteNaam('https://www.tweedekamer.nl/kamerstukken/x')).toBe('tweedekamer.nl');
  expect(siteNaam('https://zoek.officielebekendmakingen.nl/stcrt-2026-1.html')).toBe('zoek.officielebekendmakingen.nl');
  expect(siteNaam('geen adres')).toBe('document');
});
