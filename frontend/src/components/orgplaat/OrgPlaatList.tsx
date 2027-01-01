import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { EMP, type ListResult } from './model';

/** Class of an employer dot; the colours are in orgplaat.css. */
const dotClass = (emp: string) => 'e-' + emp;

/** How the codes that are no organisation are said. */
const ONBEKEND: Record<string, string> = { ext: 'een andere organisatie', min: 'een ministerie' };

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
 * Sorting and filtering live above it. What
 * changed since the previous plate is the caption's job, not the list's.
 */
export function OrgPlaatList({ result, plekLabel, werkgever, query }: OrgPlaatListProps) {
  const { openPersonDetail } = usePersonDetail();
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
      <Lijst rijen={result.rows.map((rij, i) => ({ ...rij, i }))} label="Mensen" wat="mensen">
        {(x) => (
          <LijstRij
            key={`${x.pad.join('›')}|${x.naam}|${x.i}`}
            titel={x.naam}
            feiten={[x.rol, x.plek]}
            werkgever={{ id: x.emp, naam: ONBEKEND[x.emp] ?? x.werkgever, kort: x.werkgever, kleur: x.emp }}
            gedempt={!!x.muted}
            {...(x.personId ? { onOpen: () => openPersonDetail(x.personId!) } : {})}
          />
        )}
      </Lijst>
    </nldd-container>
  );
}
