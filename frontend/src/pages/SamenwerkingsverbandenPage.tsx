import { useCallback, useId, useRef, useState } from 'react';
import { useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { usePermissions } from '@/hooks/usePermissions';
import {
  useSamenwerkingsverbanden,
  useCreateSamenwerkingsverband,
} from '@/hooks/useSamenwerkingsverbanden';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { LoadError } from '@/components/common/LoadError';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { Modal } from '@/components/common/Modal';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  SAMENWERKINGSVERBAND_TYPE_LABELS,
  SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS,
  SAMENWERKINGSVERBAND_TYPE_OPTIONS,
  type Samenwerkingsverband,
  type SamenwerkingsverbandCreate,
} from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { formatDateShort, periodeFoutmelding } from '@/utils/dates';
import { FilterSelect } from '@/components/common/FilterSelect';
import { activeValue } from '@/utils/activeFilters';

const ALL_TYPE_OPTIONS: SelectOption[] = [
  { value: '', label: 'Alle typen' },
  ...SAMENWERKINGSVERBAND_TYPE_OPTIONS,
];

function SamenwerkingsverbandRow({ swv }: { swv: Samenwerkingsverband }) {
  const { openSamenwerkingsverband } = useSamenwerkingsverbandDetail();
  return (
    <LijstRij
      titel={swv.naam}
      to={`/samenwerkingsverbanden/${swv.id}`}
      onOpen={() => openSamenwerkingsverband(swv.id)}
      soort={{
        tekst: SAMENWERKINGSVERBAND_TYPE_LABELS[swv.type] ?? swv.type,
        kleur: SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS[swv.type] ?? 'coolgray',
      }}
      feiten={[
        `${swv.aantal_leden} ${swv.aantal_leden === 1 ? 'lid' : 'leden'}`,
        swv.eind_datum && `eindigt ${formatDateShort(swv.eind_datum)}`,
      ]}
    />
  );
}

/** Reads `checked` off an nldd-checkbox-field's `change` detail. */
function checkedValue(event: Event): boolean {
  return Boolean((event as CustomEvent<{ checked?: boolean }>).detail?.checked);
}

function BeeindigdCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(checkedValue(e)), [onChange]));
  return <nldd-checkbox-field ref={ref} label="Ook beëindigde" checked={orUndef(checked)} />;
}

export function SamenwerkingsverbandenPage() {
  const { hasPermission } = usePermissions();
  const isPhone = useIsPhone();
  const formId = useId();
  const [typeFilter, setTypeFilter] = useState('');
  const [actiefOnly, setActiefOnly] = useState(true);
  const [search, setSearch] = useState('');
  const { data = [], isLoading, isLoadingError, refetch } = useSamenwerkingsverbanden({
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

  const periodeFout = periodeFoutmelding(form.start_datum, form.eind_datum);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (periodeFout) return;
    try {
      await createMutation.mutateAsync(form);
      resetForm();
    } catch {
      setError('Samenwerkingsverband aanmaken is niet gelukt.');
    }
  };

  const openForm = () => {
    resetForm();
    setShowForm(true);
  };
  const typeFilterField = (
    <FilterSelect label="Type" value={typeFilter} onChange={setTypeFilter} options={ALL_TYPE_OPTIONS} />
  );
  const actiefField = <BeeindigdCheckbox checked={!actiefOnly} onChange={(ook) => setActiefOnly(!ook)} />;

  return (
    <nldd-container gap={isPhone ? '16' : '24'}>
      <PageToolbar
        search={{ value: search, onChange: setSearch, label: 'Zoek in samenwerkingsverbanden' }}
        filters={<>{typeFilterField}{actiefField}</>}
        active={[
          ...activeValue('Type', typeFilter, setTypeFilter, ALL_TYPE_OPTIONS),
          ...(actiefOnly ? [] : [{ text: 'Ook beëindigde', onClear: () => setActiefOnly(true) }]),
        ]}
        found={isLoading || isLoadingError ? undefined : data.length === 1 ? '1 samenwerkingsverband' : `${data.length} samenwerkingsverbanden`}
        add={hasPermission('samenwerkingsverband:create') && { text: 'Nieuw samenwerkingsverband', onClick: openForm }}
      />

      <Modal
        form
        dismissText="Annuleer"
        open={showForm}
        onClose={resetForm}
        title="Nieuw samenwerkingsverband"
        size="lg"
        footer={
          <NlddButton type="submit" form={formId} loading={createMutation.isPending} text="Maak aan" />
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
                  error={periodeFout}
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
      ) : isLoadingError ? (
        <LoadError what="De samenwerkingsverbanden" onRetry={refetch} />
      ) : data.length === 0 ? (
        <LijstLeeg
          wat="samenwerkingsverbanden"
          icon="handshake"
          gefilterd={!!search.trim() || !!typeFilter}
          uitleg="Een programma, werkgroep of ander verband met leden uit meer dan één eenheid."
        />
      ) : (
        <Lijst rijen={data} wat="samenwerkingsverbanden" label="Samenwerkingsverbanden">
          {(swv) => <SamenwerkingsverbandRow key={swv.id} swv={swv} />}
        </Lijst>
      )}
    </nldd-container>
  );
}
