/** Pages whose path does not start with that of the place they belong to. */
const PARENTS: Record<string, string> = {
  '/nodes': '/corpus',
  '/leads': '/initiatieven',
  '/share-target': '/initiatieven',
  '/people': '/organisatie',
  '/samenwerkingsverbanden': '/organisatie',
  '/smoelenboek': '/organisatie',
  '/orgplaat': '/organisatie',
  '/debatten': '/parlementair',
};

/** The place in the navigation a path belongs to. */
export function placeOf(pathname: string): string {
  const base = `/${pathname.split('/')[1]}`;
  return PARENTS[base] ?? base;
}

/** Whether a menu item leads to the page you are on: exact for "/", else the place it belongs to. */
export function isCurrentPath(pathname: string, to: string): boolean {
  const path = to.split('?')[0];
  if (path === '/') return pathname === '/';
  return placeOf(pathname) === path;
}

/** The window of an eenheid, over the tree of the organisation. */
export const eenheidPath = (id: string) => `/organisatie?eenheid=${id}`;

/** The overview per eenheid, a tab of Taken. */
export const EENHEID_PATH = '/tasks?toon=eenheid';
