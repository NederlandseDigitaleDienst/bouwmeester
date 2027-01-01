import { describe, expect, it } from 'vitest';
import { afwijkendDienstverband, dienstverbandTekst, plaatsingPeriode } from './dienstverband';

describe('dienstverbandTekst', () => {
  it('names the employer where there is one', () => {
    expect(dienstverbandTekst('op_opdracht', 'ODI')).toBe('Op opdracht vanuit ODI');
    expect(dienstverbandTekst('ingehuurd', 'Bureau X')).toBe('Ingehuurd via Bureau X');
    expect(dienstverbandTekst('gedetacheerd')).toBe('Gedetacheerd');
    expect(dienstverbandTekst('in_dienst', 'ODI')).toBe('In dienst');
  });
});

describe('afwijkendDienstverband', () => {
  it('says nothing where it does not set someone apart', () => {
    expect(afwijkendDienstverband({ dienstverband: 'in_dienst' })).toBeUndefined();
    expect(afwijkendDienstverband({ dienstverband: 'extern' })).toBeUndefined();
    expect(afwijkendDienstverband({})).toBeUndefined();
    expect(afwijkendDienstverband({ dienstverband: 'extern', werkgever_naam: 'X' })).toBe('Extern, in dienst bij X');
  });
});

describe('plaatsingPeriode', () => {
  it('tells a start ahead from one that was', () => {
    expect(plaatsingPeriode('2020-01-01')).toMatch(/^Sinds /);
    expect(plaatsingPeriode('2999-01-01')).toMatch(/^Vanaf /);
    expect(plaatsingPeriode('2020-01-01', '2020-06-30')).toContain(' t/m ');
  });
});
