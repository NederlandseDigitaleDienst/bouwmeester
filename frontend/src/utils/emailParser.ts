/**
 * Client-side parsing of .eml and .msg email files dropped from Outlook.
 * Extracts subject, sender, date, body text and attachments.
 */

export interface ParsedEmail {
  subject: string;
  senderName: string;
  senderEmail: string;
  date: string | null;
  bodyText: string;
  bodyHtml: string | null;
  attachments: File[];
}

export function isEmailFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.eml') || name.endsWith('.msg');
}

function isEmlFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.eml');
}

function isMsgFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.msg');
}

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  txt: 'text/plain',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
};

/** The type by file name: a .msg names none, and the backend refuses a file without. */
export function mimeTypeByName(name: string): string {
  return MIME_BY_EXTENSION[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
}

/** The readable text of an HTML mail; many mails from Outlook have no plain version. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, head').forEach((el) => el.remove());
  // Source line breaks mean nothing in HTML; the breaks are added below.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    node.textContent = (node.textContent ?? '').replace(/\s+/g, ' ');
  }
  doc.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6').forEach((el) => el.after('\n'));
  doc.querySelectorAll('td, th').forEach((el) => el.after(' '));
  return (doc.body.textContent ?? '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parse a .eml file using postal-mime (lazy-loaded).
 */
async function parseEml(file: File): Promise<ParsedEmail> {
  const { default: PostalMime } = await import('postal-mime');
  const buffer = await file.arrayBuffer();
  const email = await PostalMime.parse(buffer);

  const from = email.from;
  const attachments: File[] = [];
  for (const att of email.attachments) {
    if (att.disposition === 'inline' && !att.filename) continue;
    const blob = new Blob([att.content as BlobPart], { type: att.mimeType });
    attachments.push(new File([blob], att.filename ?? 'bijlage', { type: att.mimeType }));
  }

  return {
    subject: email.subject ?? '',
    senderName: from?.name ?? '',
    senderEmail: from?.address ?? '',
    date: email.date ?? null,
    bodyText: email.text?.trim() ? email.text : htmlToText(email.html ?? ''),
    bodyHtml: email.html ?? null,
    attachments,
  };
}

/**
 * Parse a .msg file using @kenjiuno/msgreader (lazy-loaded).
 */
async function parseMsg(file: File): Promise<ParsedEmail> {
  const { default: MsgReader } = await import('@kenjiuno/msgreader');
  const buffer = await file.arrayBuffer();
  const reader = new MsgReader(buffer);
  const data = reader.getFileData();

  const attachments: File[] = [];
  if (data.attachments) {
    for (const attField of data.attachments) {
      const att = reader.getAttachment(attField);
      if (!att.fileName) continue;
      attachments.push(
        new File([att.content as BlobPart], att.fileName, { type: mimeTypeByName(att.fileName) }),
      );
    }
  }

  return {
    subject: data.subject ?? '',
    senderName: data.senderName ?? '',
    senderEmail: data.senderSmtpAddress ?? data.senderEmail ?? '',
    date: data.clientSubmitTime ?? data.messageDeliveryTime ?? data.creationTime ?? null,
    bodyText: data.body?.trim() ? data.body : htmlToText(data.bodyHtml ?? ''),
    bodyHtml: data.bodyHtml ?? null,
    attachments,
  };
}

/**
 * Parse an email file (.eml or .msg) and return structured data.
 * Libraries are lazy-loaded to avoid bloating the main bundle.
 */
export async function parseEmailFile(file: File): Promise<ParsedEmail> {
  if (isEmlFile(file)) return parseEml(file);
  if (isMsgFile(file)) return parseMsg(file);
  throw new Error(`Onbekend e-mailformaat: ${file.name}`);
}

/**
 * Build a text summary suitable for passing to VLAM as rawText.
 */
export function emailToRawText(email: ParsedEmail): string {
  const lines: string[] = [];
  if (email.subject) lines.push(`Onderwerp: ${email.subject}`);
  if (email.senderName || email.senderEmail) {
    const sender = email.senderName
      ? `${email.senderName} <${email.senderEmail}>`
      : email.senderEmail;
    lines.push(`Van: ${sender}`);
  }
  if (email.date) lines.push(`Datum: ${email.date}`);
  lines.push('');
  lines.push(email.bodyText);
  return lines.join('\n');
}
