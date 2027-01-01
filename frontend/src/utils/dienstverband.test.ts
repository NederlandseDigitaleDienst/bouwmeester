import { describe, expect, it } from 'vitest';
import { dienstverbandTekst, werktHierTekst } from './dienstverband';

describe('dienstverbandTekst', () => {
  it('always names the employer where it is known', () => {
    expect(dienstverbandTekst('op_opdracht', 'ODI')).toBe('Op opdracht, in dienst bij ODI');
    expect(dienstverbandTekst('in_dienst', 'ODI')).toBe('In dienst bij ODI');
    expect(dienstverbandTekst('gedetacheerd')).toBe('Gedetacheerd');
  });
});

describe('werktHierTekst', () => {
  it('says nothing where it does not set someone apart', () => {
    expect(werktHierTekst('in_dienst')).toBeUndefined();
    expect(werktHierTekst('extern')).toBeUndefined();
    expect(werktHierTekst(undefined)).toBeUndefined();
    expect(werktHierTekst('extern', { id: 'x', naam: 'X', kort: 'X' })).toBe('Extern');
    expect(werktHierTekst('op_opdracht')).toBe('Op opdracht');
  });
});
