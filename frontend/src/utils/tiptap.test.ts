import { describe, expect, it } from 'vitest';
import { toMarkdown, type TipTapNode } from './tiptap';

const doc = (...content: TipTapNode[]) => JSON.stringify({ type: 'doc', content });
const p = (...content: TipTapNode[]): TipTapNode => ({ type: 'paragraph', content });
const t = (text: string, ...marks: string[]): TipTapNode => ({ type: 'text', text, marks: marks.map((type) => ({ type })) });
const li = (...content: TipTapNode[]): TipTapNode => ({ type: 'listItem', content });

describe('toMarkdown', () => {
  it('laat markdown, tekst en andere JSON zoals ze zijn', () => {
    for (const v of ['', 'Gewoon tekst.', '# Kop\n\n**vet**', '{"foo":1}', '{"type":"doc", kapot']) expect(toMarkdown(v)).toBe(v);
  });

  it('zet opmaak om, met de spatie buiten het vet', () => {
    expect(toMarkdown(doc(p(t('Gesprek ', 'bold'), t('met '), t('Noord', 'italic'))))).toBe('**Gesprek** met *Noord*');
    expect(toMarkdown(doc(p(t('Een')), p(), p(t('Twee'))))).toBe('Een\n\nTwee');
    expect(toMarkdown(doc({ type: 'heading', attrs: { level: 3 }, content: [t('Kop')] }))).toBe('### Kop');
  });

  it('zet links en verwijzingen om zonder het adres of id te verliezen', () => {
    const link: TipTapNode = { type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.nl/a_(b)' } }] };
    const wie: TipTapNode = { type: 'mention', attrs: { id: 'u1', label: 'Noor [x]' } };
    const taak: TipTapNode = { type: 'hashtagMention', attrs: { id: 't1', label: 'Taak', mentionType: 'task' } };
    expect(toMarkdown(doc(p(link, t(' '), wie, t(' '), taak)))).toBe(
      '[site](<https://example.nl/a_(b)>) [@Noor \\[x\\]](user:u1) [#Taak](task:t1)',
    );
    expect(toMarkdown(doc(p(t('zie https://example.nl/a_b_c en a_b'))))).toBe('zie https://example.nl/a_b_c en a\\_b');
  });

  it('zet lijsten om, ook in elkaar en genummerd', () => {
    const binnen: TipTapNode = { type: 'bulletList', content: [li(p(t('diep')), { type: 'bulletList', content: [li(p(t('dieper')))] })] };
    expect(toMarkdown(doc({ type: 'bulletList', content: [li(p(t('een')), binnen), li(p(t('twee')))] }))).toBe(
      '- een\n  - diep\n    - dieper\n- twee',
    );
    expect(toMarkdown(doc({ type: 'orderedList', content: [li(p(t('een'))), li(p(t('twee')), p(t('meer')))] }))).toBe(
      '1. een\n2. twee\n\n   meer',
    );
  });

  it('leest markdown die iemand in de oude editor typte als markdown', () => {
    expect(toMarkdown(doc(p(t('**Let op**')), p(t('- een'))))).toBe('**Let op**\n- een');
  });

  it('een leeg document is leeg', () => {
    expect(toMarkdown(doc(p()))).toBe('');
  });
});
