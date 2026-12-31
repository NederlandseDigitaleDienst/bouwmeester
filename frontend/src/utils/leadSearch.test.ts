import { describe, expect, it } from 'vitest';
import type { Lead, Person } from '@/types';
import { leadMatchesSearch } from './leadSearch';
import { findPersonByContact } from './personOptions';

const lead = {
  title: 'Gemeente',
  organization: 'COA',
  description: 'Belt met **grote** haast',
  tags: ['wonen'],
  brought_by: { naam: 'Sam' },
} as unknown as Lead;

describe('leadMatchesSearch', () => {
  it('looks at the text as it reads, whoever brought it and the tags', () => {
    for (const q of ['met grote haast', 'coa', 'SAM', 'wonen', '  ']) expect(leadMatchesSearch(lead, q)).toBe(true);
    expect(leadMatchesSearch(lead, '**')).toBe(false);
  });
});

describe('findPersonByContact', () => {
  const people = [
    { id: '1', naam: 'Jan Jansen', email: 'jan@a.nl' },
    { id: '2', naam: 'Jan Jansen', email: 'jan@b.nl' },
    { id: '3', naam: 'Jantine Bos', email: 'j@c.nl' },
  ] as unknown as Person[];
  const find = (naam: string, email = '') => findPersonByContact(people, { naam, email })?.id;

  it('matches on e-mail, or on a name only one person has', () => {
    expect(find('Jan Jansen', 'JAN@b.nl')).toBe('2');
    expect(find('jantine bos')).toBe('3');
  });

  it('does not guess between namesakes, or on part of a name', () => {
    expect(find('Jan Jansen')).toBeUndefined();
    expect(find('Jan')).toBeUndefined();
    expect(find('')).toBeUndefined();
  });
});
