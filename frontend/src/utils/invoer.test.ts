import { describe, expect, it } from 'vitest';
import { bedragFout, emailFout, urlFout } from './invoer';

describe('invoer', () => {
  it('leaves an empty value to the form', () => {
    expect([emailFout(' '), urlFout(''), bedragFout('', 'Het budget')]).toEqual(['', '', '']);
  });
  it('checks the form of an address', () => {
    expect(emailFout(' naam@voorbeeld.nl ')).toBe('');
    expect(emailFout('naam@voorbeeld')).not.toBe('');
    expect(emailFout('naam voorbeeld.nl')).not.toBe('');
    expect(urlFout('https://voorbeeld.nl/a?b=1')).toBe('');
    expect(urlFout('voorbeeld.nl')).not.toBe('');
  });
  it('keeps an amount at zero or more, in whole cents', () => {
    expect(bedragFout('1200.50', 'Het budget')).toBe('');
    expect(bedragFout('-1', 'Het budget')).toBe('Het budget mag niet negatief zijn.');
    expect(bedragFout('1.005', 'Het budget')).toContain('twee cijfers');
  });
});
