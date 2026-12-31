import { useCallback, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePermissions } from '@/hooks/usePermissions';
import {
  useSamenwerkingsverbanden,
  useCreateSamenwerkingsverband,
} from '@/hooks/useSamenwerkingsverbanden';
import { Badge } from '@/components/common/Badge';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { Icon } from '@/components/nldd/Icon';
import { Modal } from '@/components/common/Modal';
import { ListTopBar } from '@/components/mobile/ListTopBar';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  SAMENWERKINGSVERBAND_TYPE_LABELS,
  SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS,
  SAMENWERKINGSVERBAND_TYPE_OPTIONS,
  type Samenwerkingsverband,
  type SamenwerkingsverbandCreate,
} from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useIsMobile } from '@/hooks/useMediaQuery';

const ALL_TYPE_OPTIONS: SelectOption[] = [
  { value: '', label: 'Alle types' },
  ...SAMENWERKINGSVERBAND_TYPE_OPTIONS,
];

/** True when the click asked for something other than plain navigation. */
function isModifiedClick(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1;
}

interface SamenwerkingsverbandCardProps {
  swv: Samenwerkingsverband;
}

/**
 * `nldd-card href` renders a real `<a>`, which is what we want for
 * middle-click/cmd-click, but a plain click still needs to go through
 * react-router rather than a full page load — same pattern as
 * `NlddListItemLink` in components/nldd/NlddLink.tsx.
 */
function SamenwerkingsverbandCard({ swv }: SamenwerkingsverbandCardProps) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const to = `/samenwerkingsverbanden/${swv.id}`;

  const onClick = useCallback(
    (event: Event) => {
      const mouse = event as MouseEvent;
      if (isModifiedClick(mouse)) return;
      event.preventDefault();
      navigate(to);
    },
    [navigate, to],
  );
  useNlddEvent(ref, 'click', onClick);

  return (
    <nldd-card ref={ref} href={to} accessible-label={swv.naam}>
      <nldd-container gap="8" padding="16">
        <nldd-container layout="row" width="full" gap="8" horizontal-alignment="right" vertical-alignment="center">
          <Badge color={SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS[swv.type] ?? 'coolgray'}>
            {SAMENWERKINGSVERBAND_TYPE_LABELS[swv.type] ?? swv.type}
          </Badge>
          <nldd-container layout="row" gap="4" vertical-alignment="center">
            <Icon name="users" size="xs" />
            <nldd-text size="xs" color="secondary"><p>{swv.aantal_leden}</p></nldd-text>
          </nldd-container>
        </nldd-container>
        <nldd-text size="sm" weight="bold"><p>{swv.naam}</p></nldd-text>
        {swv.eind_datum && (
          <nldd-text size="xs" color="secondary">
            <p>Eindigt {new Date(swv.eind_datum).toLocaleDateString('nl-NL')}</p>
          </nldd-text>
        )}
      </nldd-container>
    </nldd-card>
  );
}

/** The same samenwerkingsverband as a row, for a phone. */
function SamenwerkingsverbandRow({ swv }: SamenwerkingsverbandCardProps) {
  const details = [
    SAMENWERKINGSVERBAND_TYPE_LABELS[swv.type] ?? swv.type,
    `${swv.aantal_leden} ${swv.aantal_leden === 1 ? 'lid' : 'leden'}`,
    swv.eind_datum ? `eindigt ${new Date(swv.eind_datum).toLocaleDateString('nl-NL')}` : null,
  ];
  return (
    <NlddListItemLink to={`/samenwerkingsverbanden/${swv.id}`}>
      <nldd-text-cell text={swv.naam} supporting-text={details.filter(Boolean).join(' · ')} />
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemLink>
  );
}

/** Reads `checked` off an nldd-checkbox-field's `change` detail. */
function checkedValue(event: Event): boolean {
  return Boolean((event as CustomEvent<{ checked?: boolean }>).detail?.checked);
}

function ActiefOnlyCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(checkedValue(e)), [onChange]));
  return <nldd-checkbox-field ref={ref} label="Alleen actieve" checked={orUndef(checked)} />;
}

export function SamenwerkingsverbandenPage() {
  const { hasPermission } = usePermissions();
  const isMobile = useIsMobile();
  const formId = useId();
  const [typeFilter, setTypeFilter] = useState('');
  const [actiefOnly, setActiefOnly] = useState(true);
  const [search, setSearch] = useState('');
  const { data = [], isLoading } = useSamenwerkingsverbanden({
    type: typeFilter || undefined,
    actief: actiefOnly ? true : undefined,
    search: search || undefined,
  });
  const createMutation = useCreateSamenwerkingsverband();

  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<SamenwerkingsverbandCreate>({
    naam: '',
    type: 'programma',
  });

  const resetForm = () => {
    setForm({ naam: '', type: 'programma' });
    setError(null);
    setShowForm(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await createMutation.mutateAsync(form);
      resetForm();
    } catch {
      setError('Fout bij aanmaken samenwerkingsverband.');
    }
  };

  const openForm = () => {
    resetForm();
    setShowForm(true);
  };
  const typeFilterField = (
    <CreatableSelect
      label="Type"
      value={typeFilter}
      onChange={setTypeFilter}
      options={ALL_TYPE_OPTIONS}
      searchable={false}
      hideOptional
    />
  );
  const actiefField = <ActiefOnlyCheckbox checked={actiefOnly} onChange={setActiefOnly} />;

  return (
    <nldd-container gap={isMobile ? '12' : '24'}>
      {isMobile ? (
        <ListTopBar
          search={search}
          onSearch={setSearch}
          placeholder="Zoek op naam"
          activeFilters={(typeFilter ? 1 : 0) + (actiefOnly ? 0 : 1)}
          filters={
            <>
              {typeFilterField}
              {actiefField}
            </>
          }
        >
          {hasPermission('samenwerkingsverband:create') && (
            <NlddIconButton
              icon="plus"
              accessibleLabel="Nieuw samenwerkingsverband"
              variant="primary"
              onClick={openForm}
            />
          )}
        </ListTopBar>
      ) : (
        <nldd-toolbar accessible-label="Samenwerkingsverbandacties">
          {/* `min-width` makes the item fluid, per its own docs, and that is what
              gives the wrap row below a width to break against. Without it the
              item measures its content, the row measures the item, and both end
              at zero: filters that take up space and show nothing. */}
          <nldd-toolbar-item slot="start" priority={1} min-width="464px">
            <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
              <nldd-container width="256px">
                <Input
                  label="Zoeken"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Naam..."
                  hideOptional
                />
              </nldd-container>
              <nldd-container width="192px">
                {typeFilterField}
              </nldd-container>
              {actiefField}
            </nldd-container>
          </nldd-toolbar-item>
          {hasPermission('samenwerkingsverband:create') && (
            <nldd-toolbar-item slot="end">
              <NlddButton
                variant="primary"
                startIcon="plus"
                onClick={openForm}
                text="Nieuw samenwerkingsverband"
                compactBelowSm
              />
              <nldd-menu-item slot="overflow" text="Nieuw samenwerkingsverband" icon="plus"></nldd-menu-item>
            </nldd-toolbar-item>
          )}
        </nldd-toolbar>
      )}

      <Modal
        open={showForm}
        onClose={resetForm}
        title="Nieuw samenwerkingsverband"
        size="lg"
        footer={
          <>
            <NlddButton variant="secondary" onClick={resetForm} text="Annuleren" />
            <NlddButton type="submit" form={formId} loading={createMutation.isPending} text="Aanmaken" />
          </>
        }
      >
        {showForm && (
          <nldd-form>
          <form id={formId} onSubmit={handleSubmit}>
            <nldd-container gap="16">
              <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="16">
                <Input
                  label="Naam"
                  value={form.naam}
                  onChange={(e) => setForm((f) => ({ ...f, naam: e.target.value }))}
                  autoComplete="organization"
                  required
                  autoFocus
                />
                <CreatableSelect
                  label="Type"
                  value={form.type}
                  onChange={(v) => setForm((f) => ({ ...f, type: v }))}
                  options={SAMENWERKINGSVERBAND_TYPE_OPTIONS}
                  searchable={false}
                  required
                />
                <Input
                  label="Startdatum"
                  type="date"
                  value={form.start_datum ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, start_datum: e.target.value || null }))}
                />
                <Input
                  label="Einddatum"
                  type="date"
                  value={form.eind_datum ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, eind_datum: e.target.value || null }))}
                />
              </nldd-container>
              <RichTextFormField
                label="Beschrijving"
                value={form.beschrijving ?? ''}
                onChange={(v) => setForm((f) => ({ ...f, beschrijving: v }))}
                rows={3}
              />
              {error && <nldd-text size="sm" color="critical"><p>{error}</p></nldd-text>}
            </nldd-container>
          </form>
          </nldd-form>
        )}
      </Modal>

      {isLoading ? (
        <nldd-container layout="row" horizontal-alignment="center" padding="48"><LoadingSpinner /></nldd-container>
      ) : data.length === 0 ? (
        <nldd-container padding="48" horizontal-alignment="center">
          <nldd-text size="sm" color="secondary" horizontal-alignment="center">
            <p>Geen samenwerkingsverbanden gevonden.</p>
          </nldd-text>
        </nldd-container>
      ) : isMobile ? (
        <nldd-list accessible-label="Samenwerkingsverbanden">
          {data.map((swv) => (
            <SamenwerkingsverbandRow key={swv.id} swv={swv} />
          ))}
        </nldd-list>
      ) : (
        <nldd-collection layout="grid" item-min-width="280px" gap="12">
          {data.map((swv) => (
            <SamenwerkingsverbandCard key={swv.id} swv={swv} />
          ))}
        </nldd-collection>
      )}
    </nldd-container>
  );
}
