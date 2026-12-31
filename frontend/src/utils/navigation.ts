/** Whether a menu item leads to the page you are on: exact for "/", prefix for the rest. */
export function isCurrentPath(pathname: string, to: string): boolean {
  const path = to.split('?')[0];
  if (path === '/') return pathname === '/';
  return pathname === path || pathname.startsWith(`${path}/`);
}
