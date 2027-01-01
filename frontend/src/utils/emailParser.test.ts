import { describe, expect, it } from 'vitest';
import { emailToRawText, htmlToText, mimeTypeByName, parseEmailFile } from './emailParser';

describe('emailParser', () => {
  it('reads the text of a mail that only has HTML', async () => {
    const mail = [
      'From: Kim Proef <kim@testdam.example>',
      'Subject: Vraag',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<html><head><style>p{color:red}</style></head><body><p>Past het bij\nde <b>bijstand</b>?</p><p>Groet</p></body></html>',
    ].join('\r\n');
    const file = new File([mail], 'vraag.eml');
    file.arrayBuffer ??= async () => new TextEncoder().encode(mail).buffer as ArrayBuffer;
    const text = emailToRawText(await parseEmailFile(file));
    expect(text).toContain('Past het bij de bijstand?\nGroet');
    expect(text).not.toContain('color');
  });

  it('keeps table cells and lines apart', () => {
    expect(htmlToText('<table><tr><td>Naam</td><td>Kim</td></tr><tr><td>Tel</td></tr></table>')).toBe('Naam Kim\nTel');
  });

  it('knows the type of an attachment by its name', () => {
    expect(mimeTypeByName('Nota.v2.PDF')).toBe('application/pdf');
    expect(mimeTypeByName('zonder')).toBe('');
  });
});
