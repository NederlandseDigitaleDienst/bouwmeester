import { Fragment, type ReactNode } from 'react';

/**
 * Tekst met de regeleinden die iemand zelf typte, als `<br>`. `toon` tekent
 * de inhoud van één regel, bijvoorbeeld om adressen aanklikbaar te maken.
 */
export function regels(tekst: string, toon: (regel: string) => ReactNode = (r) => r): ReactNode {
  const delen = tekst.split('\n');
  if (delen.length === 1) return toon(tekst);
  return delen.map((regel, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {toon(regel)}
    </Fragment>
  ));
}
