import { useCallback, useRef, useState, useMemo, type ReactNode } from 'react';
import { useAppConfig, useUpdateAppConfig, type AppConfigEntry } from '@/hooks/useAdmin';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { LoadError } from '@/components/common/LoadError';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';

interface ConfigGroup {
  label: string;
  description: string;
  icon: ReactNode;
  entries: AppConfigEntry[];
}

const GROUP_DEFS: { prefix: string[]; label: string; description: string; icon: ReactNode }[] = [
  {
    prefix: ['ANTHROPIC_', 'LLM_', 'VLAM_'],
    label: 'LLM-instellingen',
    description: 'API-sleutels en modelconfiguratie voor Claude en VLAM.',
    icon: <nldd-icon icon="sparkles" size="20" color="accent" tile />,
  },
  {
    prefix: ['MATTERMOST_'],
    label: 'Mattermost',
    description: 'Configuratie voor de Mattermost-integratie (notificaties, slash-commando\u2019s).',
    icon: <nldd-icon icon="message-rectangle-text" size="20" color="accent" tile />,
  },
];

function groupConfig(entries: AppConfigEntry[]): ConfigGroup[] {
  const groups: ConfigGroup[] = GROUP_DEFS.map((def) => ({
    label: def.label,
    description: def.description,
    icon: def.icon,
    entries: [],
  }));
  const other: AppConfigEntry[] = [];

  for (const entry of entries) {
    const idx = GROUP_DEFS.findIndex((def) =>
      def.prefix.some((p) => entry.key.startsWith(p)),
    );
    if (idx >= 0) {
      groups[idx].entries.push(entry);
    } else {
      other.push(entry);
    }
  }

  // Append ungrouped entries as "Overig" if any
  if (other.length > 0) {
    groups.push({
      label: 'Overig',
      description: 'Overige configuratie.',
      icon: null,
      entries: other,
    });
  }

  return groups.filter((g) => g.entries.length > 0);
}

export function ConfigManager() {
  const { data: config, isLoading, isLoadingError, refetch } = useAppConfig();
  const groups = useMemo(() => groupConfig(config ?? []), [config]);

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De configuratie" singular onRetry={refetch} />;

  if (groups.length === 0) {
    return <nldd-inline-dialog text="Geen configuratie beschikbaar" />;
  }

  return (
    <nldd-container gap="24" max-width="720px">
      <nldd-text size="sm" color="secondary"><p>Wijzigingen worden direct actief.</p></nldd-text>

      {groups.map((group) => (
        <nldd-container key={group.label} gap="12">
          <nldd-container layout="row" gap="12" vertical-alignment="center">
            {group.icon}
            <nldd-container grow width="0" gap="0">
              <nldd-title size="display-6"><h2>{group.label}</h2></nldd-title>
              <nldd-text size="xs" color="secondary"><p>{group.description}</p></nldd-text>
            </nldd-container>
          </nldd-container>
          <nldd-list appearance="box-base" accessible-label={group.label}>
            {group.entries.map((entry) => (
              <ConfigRow key={entry.id} entry={entry} />
            ))}
          </nldd-list>
        </nldd-container>
      ))}
    </nldd-container>
  );
}

function updatedText(entry: AppConfigEntry): string | null {
  if (!entry.updated_by) return null;
  const at = new Date(entry.updated_at).toLocaleDateString('nl-NL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Laatst gewijzigd door ${entry.updated_by} op ${at}`;
}

/** One setting: the row shows its value and opens a sheet to change it. */
function ConfigRow({ entry }: { entry: AppConfigEntry }) {
  const updateConfig = useUpdateAppConfig();
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const fieldRef = useRef<HTMLElement>(null);

  useNlddEvent(fieldRef, 'input', useCallback((e: Event) => setValue(eventValue(e)), []));
  useNlddValue(fieldRef, value);

  const handleSave = () => {
    updateConfig.mutate(
      { key: entry.key, value },
      {
        onSuccess: () => {
          setEditing(false);
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
      },
    );
  };

  const updated = updatedText(entry);

  if (!entry.can_edit) {
    return (
      <nldd-list-item>
        <nldd-text-cell text={entry.key} supporting-text={`${entry.value || 'Niet ingesteld'} · Alleen voor een systeembeheerder`} />
      </nldd-list-item>
    );
  }

  return (
    <>
      <NlddListItemButton
        onClick={() => {
          // A secret starts empty: its value never reaches the browser.
          setValue(entry.is_secret ? '' : entry.value);
          setEditing(true);
        }}
      >
        <nldd-text-cell text={entry.key} supporting-text={entry.value || 'Niet ingesteld'} />
        {(saved || entry.is_secret) && (
          <nldd-cell width="fit-content">
            {saved ? (
              <nldd-tag text="Opgeslagen" icon="check-mark" color="success" size="sm" />
            ) : (
              <nldd-tag text="Geheim" color="warning" size="sm" />
            )}
          </nldd-cell>
        )}
        <nldd-spacer-cell size="8" />
        <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
      </NlddListItemButton>

      {editing && (
          <Modal
            form
            dismissText="Annuleer"
            open
            onClose={() => setEditing(false)}
            title={entry.key}
            placement="right"
            size="sm"
            footer={
              <FormModalFooter
                onSubmit={handleSave}
                submitLabel="Bewaar"
                isLoading={updateConfig.isPending}
              />
            }
          >
            <nldd-container gap="16">
              {entry.description && (
                <nldd-text size="sm" color="secondary"><p>{entry.description}</p></nldd-text>
              )}
              <nldd-form-field label={entry.is_secret ? 'Nieuwe waarde' : 'Waarde'}>
                <nldd-text-field ref={fieldRef} />
              </nldd-form-field>
              {updated && <nldd-text size="xs" color="secondary"><p>{updated}</p></nldd-text>}
            </nldd-container>
          </Modal>
      )}
    </>
  );
}
