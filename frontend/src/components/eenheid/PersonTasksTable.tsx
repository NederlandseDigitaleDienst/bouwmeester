import { useRef, useState } from 'react';
import { PersonTasksSheet } from '@/components/eenheid/PhoneOverviewLists';
import { useNlddEvent } from '@/components/nldd/events';
import type { EenheidPersonTaskStats } from '@/types';

function PersonRow({ person, onOpen }: { person: EenheidPersonTaskStats; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onOpen);
  return (
    <nldd-table-row>
      <nldd-cell width="full" row-header>
        <nldd-text weight="bold">
          <p><nldd-button ref={ref} size="inherit" appearance="neutral-transparent" text={person.person_naam} /></p>
        </nldd-text>
      </nldd-cell>
      <nldd-text-cell text={String(person.open_count)} horizontal-alignment="right" hide-below="lg" />
      <nldd-text-cell text={String(person.in_progress_count)} horizontal-alignment="right" hide-below="lg" />
      <nldd-text-cell text={String(person.done_count)} horizontal-alignment="right" hide-below="lg" />
      <nldd-text-cell
        text={String(person.overdue_count)}
        horizontal-alignment="right"
        color={person.overdue_count > 0 ? 'critical' : 'secondary'}
      />
    </nldd-table-row>
  );
}

/** Tasks per person as a table; a name opens that person's tasks beside it. */
export function PersonTasksTable({ people }: { people: EenheidPersonTaskStats[] }) {
  const [selected, setSelected] = useState<EenheidPersonTaskStats | null>(null);
  return (
    <>
      <nldd-table
        columns="minmax(200px,1fr) 100px 140px 100px 100px"
        sm-columns="minmax(0,1fr) 72px"
        md-columns="minmax(0,1fr) 100px"
        accessible-label="Taken per persoon"
      >
        <nldd-table-row slot="header">
          <nldd-text-cell text="Persoon" />
          <nldd-text-cell text="Open" horizontal-alignment="right" hide-below="lg" />
          <nldd-text-cell text="In uitvoering" horizontal-alignment="right" hide-below="lg" />
          <nldd-text-cell text="Afgerond" horizontal-alignment="right" hide-below="lg" />
          <nldd-text-cell text="Verlopen" horizontal-alignment="right" />
        </nldd-table-row>
        {people.map((person) => (
          <PersonRow key={person.person_id} person={person} onOpen={() => setSelected(person)} />
        ))}
      </nldd-table>
      {selected && <PersonTasksSheet person={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
