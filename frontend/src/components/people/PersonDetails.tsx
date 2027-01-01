import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { Koppelingen } from '@/components/common/Koppelingen';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { PersonPlaatsingen } from '@/components/people/PersonPlaatsingen';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { usePersonSummary } from '@/hooks/usePeople';
import { useSamenwerkingsverbandenForPerson } from '@/hooks/useSamenwerkingsverbanden';
import {
  NODE_TYPE_COLORS,
  PHONE_LABELS,
  SAMENWERKINGSVERBAND_TYPE_LABELS,
  STAKEHOLDER_ROL_LABELS,
  TASK_PRIORITY_LABELS,
} from '@/types';
import type { Person } from '@/types';
import { formatDateShort } from '@/utils/dates';

interface PersonDetailsProps {
  person: Person;
  /** Close the card and go to another page. */
  onGoTo: (path: string) => void;
  onClose: () => void;
  /** The form for a new team is open. */
  placing: boolean;
  onPlaced: () => void;
}

/** The sections of the card: how to reach someone, where they work and on what. */
export function PersonDetails({ person, onGoTo, onClose, placing, onPlaced }: PersonDetailsProps) {
  return (
    <nldd-container gap="24">
      <Contact person={person} />
      <PersonPlaatsingen person={person} onGoTo={onGoTo} placing={placing} onPlaced={onPlaced} />
      <Samenwerkingen person={person} />
      <Werk person={person} />
      <Koppelingen van="people" id={person.id} naam={person.naam} onClose={onClose} />
      <Bronnen person={person} />
    </nldd-container>
  );
}

function CopyButton({ value }: { value: string }) {
  const { copied, copy } = useCopyToClipboard(1500);
  return (
    <nldd-cell>
      <NlddIconButton
        icon={copied ? 'check-mark' : 'copy'}
        accessibleLabel={copied ? 'Gekopieerd' : `Kopieer ${value}`}
        variant="neutral-transparent"
        size="sm"
        onClick={() => void copy(value)}
      />
    </nldd-cell>
  );
}

function Contact({ person }: { person: Person }) {
  const emails = person.emails.length > 0
    ? person.emails.map((e) => ({ adres: e.email, standaard: e.is_default }))
    : person.email ? [{ adres: person.email, standaard: true }] : [];
  if (emails.length + person.phones.length === 0) return null;
  const note = (isDefault: boolean, among: number) => (isDefault && among > 1 ? 'standaard' : null);
  return (
    <DetailSection title="Contact">
      <nldd-list appearance="simple" accessible-label={`Contactgegevens van ${person.naam}`}>
        {emails.map(({ adres, standaard }) => (
          <nldd-list-item key={adres} size="sm">
            <nldd-text-cell supporting-text={['E-mail', note(standaard, emails.length)].filter(Boolean).join(', ')}>
              <nldd-text><p><nldd-link href={`mailto:${adres}`} text={adres} /></p></nldd-text>
            </nldd-text-cell>
            <CopyButton value={adres} />
          </nldd-list-item>
        ))}
        {person.phones.map((p) => (
          <nldd-list-item key={p.id} size="sm">
            <nldd-text-cell
              supporting-text={[PHONE_LABELS[p.label] ?? p.label, note(p.is_default, person.phones.length)].filter(Boolean).join(', ')}
            >
              <nldd-text><p><nldd-link href={`tel:${p.phone_number}`} text={p.phone_number} /></p></nldd-text>
            </nldd-text-cell>
            <CopyButton value={p.phone_number} />
          </nldd-list-item>
        ))}
      </nldd-list>
    </DetailSection>
  );
}

function Samenwerkingen({ person }: { person: Person }) {
  const { openSamenwerkingsverband } = useSamenwerkingsverbandDetail();
  const { closePersonDetail } = usePersonDetail();
  // The card closes, because it may lie over the window of this very one.
  const open = (id: string) => {
    openSamenwerkingsverband(id);
    closePersonDetail();
  };
  const { data: lidmaatschappen = [] } = useSamenwerkingsverbandenForPerson(person.id);
  if (lidmaatschappen.length === 0) return null;
  return (
    <DetailSection title="Samenwerkingsverbanden">
      <nldd-list appearance="simple" accessible-label={`Samenwerkingsverbanden van ${person.naam}`}>
        {lidmaatschappen.map((lid) => (
          <NlddListItemButton key={lid.id} size="sm" onClick={() => open(lid.samenwerkingsverband_id)}>
            <nldd-text-cell
              text={lid.samenwerkingsverband_naam}
              supporting-text={[
                lid.rol,
                SAMENWERKINGSVERBAND_TYPE_LABELS[lid.samenwerkingsverband_type] ?? lid.samenwerkingsverband_type,
              ].filter(Boolean).join(' · ')}
            />
            <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
          </NlddListItemButton>
        ))}
      </nldd-list>
    </DetailSection>
  );
}

/** Tasks and dossiers, as far as the viewer may see them. */
function Werk({ person }: { person: Person }) {
  const { nodeLabel } = useVocabulary();
  const { openTaskDetail } = useTaskDetail();
  const { openNodeDetail } = useNodeDetail();
  const { data: summary, isLoading } = usePersonSummary(person.id);
  if (isLoading) return <LoadingSpinner size="sm" padding="4" />;
  if (!summary) return null;
  const rest = summary.open_task_count - summary.open_tasks.length;
  const counts = [
    rest > 0 && `En nog ${rest} open`,
    summary.done_task_count > 0 && `${summary.done_task_count} afgerond`,
  ].filter(Boolean).join(', ');
  return (
    <>
      {summary.open_task_count + summary.done_task_count > 0 && (
        <DetailSection title="Open taken" count={summary.open_task_count}>
          {summary.open_tasks.length > 0 && (
            <nldd-list appearance="simple" accessible-label={`Open taken van ${person.naam}`}>
              {summary.open_tasks.map((task) => (
                <NlddListItemButton key={task.id} size="sm" onClick={() => openTaskDetail(task.id, person.naam)}>
                  <nldd-text-cell
                    text={task.title}
                    supporting-text={[
                      // Only a priority that asks for attention.
                      ['kritiek', 'hoog'].includes(task.priority) && TASK_PRIORITY_LABELS[task.priority],
                      task.due_date && formatDateShort(task.due_date),
                    ].filter(Boolean).join(' · ')}
                  />
                  <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
                </NlddListItemButton>
              ))}
            </nldd-list>
          )}
          {counts && <nldd-text size="sm" color="secondary"><p>{counts}</p></nldd-text>}
        </DetailSection>
      )}
      {summary.stakeholder_nodes.length > 0 && (
        <DetailSection title="Betrokken bij" count={summary.stakeholder_nodes.length}>
          <nldd-list appearance="simple" accessible-label={`Dossiers van ${person.naam}`}>
            {summary.stakeholder_nodes.map((node) => (
              <NlddListItemButton
                key={`${node.node_id}-${node.stakeholder_rol}`}
                size="sm"
                onClick={() => openNodeDetail(node.node_id, person.naam)}
              >
                <nldd-text-cell
                  text={node.node_title}
                  supporting-text={STAKEHOLDER_ROL_LABELS[node.stakeholder_rol] ?? node.stakeholder_rol}
                />
                <nldd-spacer-cell size="8" />
                <nldd-cell>
                  <Badge color={NODE_TYPE_COLORS[node.node_type as keyof typeof NODE_TYPE_COLORS] ?? 'coolgray'}>
                    {nodeLabel(node.node_type)}
                  </Badge>
                </nldd-cell>
              </NlddListItemButton>
            ))}
          </nldd-list>
        </DetailSection>
      )}
    </>
  );
}

/** Where a public source says more about someone. */
function Bronnen({ person }: { person: Person }) {
  if (!person.tk_persoon_id && !person.wikidata_qid) return null;
  return (
    <DetailSection title="Elders">
      <nldd-container layout="wrap" gap="16">
        {person.tk_persoon_id && (
          <nldd-link
            href={`https://www.tweedekamer.nl/kamerleden_en_commissies/alle_kamerleden/${person.tk_persoon_id}`}
            text="Tweede Kamer"
            target="_blank"
            size="sm"
          />
        )}
        {person.wikidata_qid && (
          <nldd-link href={`https://www.wikidata.org/wiki/${person.wikidata_qid}`} text="Wikidata" target="_blank" size="sm" />
        )}
      </nldd-container>
    </DetailSection>
  );
}
