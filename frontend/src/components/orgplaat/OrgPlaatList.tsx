import { PersonName } from '@/components/people/PersonName';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { EMP, type ListResult } from './model';

/** Class of an employer dot; the colours are in orgplaat.css. */
const dotClass = (emp: string) => 'e-' + emp;

export function EmpDot({ emp }: { emp: string }) {
  return (
    <svg viewBox="0 0 10 10" data-orgplaat-dot="" aria-hidden="true">
      <circle cx="5" cy="5" r="5" className={dotClass(emp)} />
    </svg>
  );
}

interface OrgPlaatListProps {
  result: ListResult;
  /** Label of the chosen place, '' for all places. */
  plekLabel: string;
  werkgever: string;
  query: string;
}

/**
 * One row per person with role, employer and place (the boxes around them).
 * Sorting and filtering live above it, on purpose not in nldd-table. What
 * changed since the previous plate is the caption's job, not the list's.
 */
export function OrgPlaatList({ result, plekLabel, werkgever, query }: OrgPlaatListProps) {
  const isPhone = useIsPhone();
  const n = result.total;
  const q = query.trim();
  const total =
    `${n} ${n === 1 ? 'persoon' : 'mensen'}` +
    (plekLabel ? ` in ${plekLabel}` : '') +
    (werkgever ? ` bij ${EMP[werkgever] ?? werkgever}` : '') +
    (q ? ` met "${q}"` : '');

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-text size="md" weight="bold">
          <p>{total}</p>
        </nldd-text>
        <nldd-text size="sm" color="secondary">
          {result.counts.map(([emp, c], i) => (
            <span key={emp}>
              {i > 0 && ' · '}
              <EmpDot emp={emp} /> {c} {EMP[emp] ?? emp}
            </span>
          ))}
        </nldd-text>
        {plekLabel && (
          <nldd-text size="sm" color="secondary">
            <p>
              Geteld wordt wie in het vak staat, dus wie eraan werkt; de stippen zeggen bij wie die mensen in
              dienst zijn.
            </p>
          </nldd-text>
        )}
      </nldd-container>
      {isPhone ? (
        // Four columns do not fit on a phone, and hiding two of them hid the
        // place and the employer. As a row everything stays.
        <nldd-list accessible-label="Mensen">
          {result.rows.map((x, i) => (
            <nldd-list-item key={`${x.pad.join('›')}|${x.naam}|${i}`}>
              <nldd-text-cell
                color={x.muted ? 'secondary' : 'content'}
                supporting-text={[x.rol, x.werkgever, x.plek].filter(Boolean).join(' · ')}
                {...(x.personId ? {} : { text: x.naam })}
              >
                {x.personId && <nldd-text><p><PersonName id={x.personId} naam={x.naam} /></p></nldd-text>}
              </nldd-text-cell>
            </nldd-list-item>
          ))}
        </nldd-list>
      ) : (
        <nldd-table
          accessible-label="Mensen"
          columns="minmax(150px,1fr) minmax(170px,1.3fr) 110px minmax(240px,2fr)"
          sm-columns="minmax(120px,1fr) minmax(140px,1fr)"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell size="sm" color="secondary" text="Naam" />
            <nldd-text-cell size="sm" color="secondary" text="Rol" />
            <nldd-text-cell size="sm" color="secondary" text="Werkgever" hide-below="md" />
            <nldd-text-cell size="sm" color="secondary" text="Plek" hide-below="md" />
          </nldd-table-row>
          {result.rows.map((x, i) => (
            <nldd-table-row key={`${x.pad.join('›')}|${x.naam}|${i}`}>
              <nldd-text-cell color={x.muted ? 'secondary' : 'content'} {...(x.personId ? {} : { text: x.naam })}>
                {x.personId && <nldd-text><p><PersonName id={x.personId} naam={x.naam} /></p></nldd-text>}
              </nldd-text-cell>
              <nldd-text-cell text={x.rol} color="secondary" />
              <nldd-text-cell text={x.werkgever} hide-below="md" />
              <nldd-text-cell text={x.plek} hide-below="md" />
            </nldd-table-row>
          ))}
        </nldd-table>
      )}
    </nldd-container>
  );
}
