/** The site a link goes to: "tweedekamer.nl", or "document" for an address that is none. */
export function siteNaam(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'document';
  } catch {
    return 'document';
  }
}
