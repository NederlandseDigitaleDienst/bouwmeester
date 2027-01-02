import { Modal } from '@/components/common/Modal';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useCreateOpdracht, useUpdateOpdracht, useAddOpdrachtNodeKoppeling, useRemoveOpdrachtNodeKoppeling } from '@/hooks/useOpdrachten';
import { useNodes } from '@/hooks/useNodes';
import { queryKeys } from '@/hooks/queryKeys';
import { usePeople } from '@/hooks/usePeople';
import { useOrganisatieFlat, useCreateOrganisatieEenheid } from '@/hooks/useOrganisatie';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { buildPersonOptions } from '@/utils/personOptions';
import { Badge } from '@/components/common/Badge';
import { NieuwInstrumentDialog } from './NieuwInstrumentDialog';
import {
  OpdrachtType,
  OpdrachtStatus,
  Kostensoort,
  OPDRACHT_TYPE_LABELS,
  OPDRACHT_STATUS_LABELS,
  KOSTENSOORT_LABELS,
  NODE_TYPE_COLORS,
  NODE_TYPE_LABELS,
  OPDRACHT_NODE_RELATIE_LABELS,
  NodeType,
  type Opdracht,
  type OpdrachtCreate,
  type OpdrachtUpdate,
  type OpdrachtNodeResponse,
  type CorpusNode,
} from '@/types';
import { periodeFoutmelding } from '@/utils/dates';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { bedragFout } from '@/utils/invoer';
import { eenheidOptie } from '@/utils/eenheid';

interface OpdrachtFormProps {
  opdracht?: Opdracht;
  /** Na opslaan, en bij Annuleer. */
  onClose: () => void;
  defaults?: { instrument_id?: string };
}

/** Het venster om een opdracht te maken of te bewerken, in de volgorde van het detailvenster. */
export function OpdrachtForm({ opdracht, onClose, defaults }: OpdrachtFormProps) {
  const isEdit = !!opdracht;
  // An imported opdracht has no instrument until someone chooses one; the rest
  // of it can be edited before that.
  const zonderInstrument = isEdit && !opdracht.instrument_id;
  const createMutation = useCreateOpdracht();
  const updateMutation = useUpdateOpdracht();
  const createOrganisatieEenheid = useCreateOrganisatieEenheid();
  const addKoppeling = useAddOpdrachtNodeKoppeling();
  const removeKoppeling = useRemoveOpdrachtNodeKoppeling();
  // limit=500 (backend max) so the instrument picker isn't truncated at the
  // default 100; the dropdown must show every instrument.
  const { data: instrumenten = [] } = useNodes(NodeType.INSTRUMENT, undefined, 500);
  const { data: allNodes = [] } = useNodes(undefined, undefined, 500);
  const { data: people = [] } = usePeople();
  const { data: eenheden = [] } = useOrganisatieFlat();
  // Externe orgs zitten nu in dezelfde tabel als interne; filter op niet-synthetisch.
  const externeOrgs = eenheden.filter(
    (e) => e.bron !== 'synthetisch' && !['ministerie', 'directoraat_generaal', 'directie', 'afdeling', 'cluster', 'bureau', 'team'].includes(e.type),
  );
  const { currentPerson } = useCurrentPerson();
  const queryClient = useQueryClient();

  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    type: opdracht?.type || OpdrachtType.OPDRACHT,
    titel: opdracht?.titel || '',
    beschrijving: opdracht?.beschrijving || '',
    begrotingsjaar: opdracht?.begrotingsjaar || new Date().getFullYear(),
    budget: opdracht?.budget?.toString() || '',
    gerealiseerd: opdracht?.gerealiseerd?.toString() || '',
    kostensoort: opdracht?.kostensoort || '',
    volgend_jaar_benodigd: opdracht?.volgend_jaar_benodigd?.toString() || '',
    volgend_jaar_aangevraagd: opdracht?.volgend_jaar_aangevraagd?.toString() || '',
    instrument_id: opdracht?.instrument_id || defaults?.instrument_id || '',
    opdrachtnemer_eenheid_id: opdracht?.opdrachtnemer_eenheid_id || '',
    opdrachtgever_id: opdracht?.opdrachtgever_id || '',
    verantwoordelijke_id: opdracht?.verantwoordelijke_id || '',
    subsidieregeling: opdracht?.subsidieregeling || '',
    beschikking_nummer: opdracht?.beschikking_nummer || '',
    status: opdracht?.status || OpdrachtStatus.CONCEPT,
    referentie: opdracht?.referentie || '',
    startdatum: opdracht?.startdatum || '',
    einddatum: opdracht?.einddatum || '',
  });

  // Inline "nieuw instrument" dialog: opened from the instrument dropdown's
  // create action, prefilled with the text the user typed.
  // `seq` increments on every open so the dialog remounts and its title
  // field re-initialises from the freshly typed text (useState reads its
  // initial value only once per mount).
  const [instrumentDialog, setInstrumentDialog] = useState<{ open: boolean; titel: string; seq: number }>({
    open: false,
    titel: '',
    seq: 0,
  });

  const [koppelingen, setKoppelingen] = useState<OpdrachtNodeResponse[]>(opdracht?.node_koppelingen || []);
  const [newKoppelingNodeId, setNewKoppelingNodeId] = useState('');
  const [newKoppelingRelatie, setNewKoppelingRelatie] = useState('draagt_bij_aan');

  const instrumentOptions: SelectOption[] = instrumenten.map(n => ({
    value: n.id,
    label: n.title,
  }));

  const opdrachtnemerOptions: SelectOption[] = externeOrgs.map(o => ({
    value: o.id,
    label: o.afkorting || o.naam,
    description: o.afkorting ? o.naam : undefined,
    aliases: o.naam,
  }));

  const verantwoordelijkeOptions: SelectOption[] = buildPersonOptions(people, currentPerson);

  const opdrachtgeverOptions: SelectOption[] = eenheden.map(eenheidOptie);

  const handleCreateOpdrachtnemer = async (text: string): Promise<string | null> => {
    // Nieuwe externe org wordt aangemaakt onder synthetische "Marktpartijen en
    // overige" parent (gezocht in eenheden); bron blijft handmatig.
    const marktpartijenParent = eenheden.find(
      (e) => e.bron === 'synthetisch' && e.naam === 'Marktpartijen en overige',
    );
    const result = await createOrganisatieEenheid.mutateAsync({
      naam: text,
      type: 'overig',
      parent_id: marktpartijenParent?.id ?? null,
    });
    return result?.id || null;
  };

  // Returns null: actual creation happens in the dialog, which sets the
  // instrument id via onChange on success. CreatableSelect treats a null
  // return as a soft success (closes + clears its query).
  const handleCreateInstrument = async (text: string): Promise<string | null> => {
    setInstrumentDialog(d => ({ open: true, titel: text, seq: d.seq + 1 }));
    return null;
  };

  const nodeOptions: SelectOption[] = allNodes
    .filter(n => !koppelingen.some(k => k.node_id === n.id))
    .map(n => ({
      value: n.id,
      label: n.title,
      description: NODE_TYPE_LABELS[n.node_type] ?? n.node_type,
    }));

  const koppelingCheck = useFormCheck({ node: !newKoppelingNodeId && 'Er moet een onderwerp gekozen zijn.' });
  const handleAddKoppeling = async () => {
    if (!opdracht || !koppelingCheck.check()) return;
    let result: OpdrachtNodeResponse;
    try {
      result = await addKoppeling.mutateAsync({
        opdrachtId: opdracht.id,
        data: { node_id: newKoppelingNodeId, relatie_type: newKoppelingRelatie },
      });
    } catch {
      return; // useMutationWithError shows the reason
    }
    const selectedNode = allNodes.find(n => n.id === newKoppelingNodeId);
    setKoppelingen(prev => [...prev, {
      ...result,
      node_title: selectedNode?.title || null,
      node_type: selectedNode?.node_type || null,
    }]);
    setNewKoppelingNodeId('');
  };

  const handleRemoveKoppeling = async (koppelingId: string) => {
    if (!opdracht) return;
    try {
      await removeKoppeling.mutateAsync({ opdrachtId: opdracht.id, koppelingId });
    } catch {
      return;
    }
    setKoppelingen(prev => prev.filter(k => k.id !== koppelingId));
  };

  const periodeFout = periodeFoutmelding(form.startdatum, form.einddatum);

  const jaarOk = form.begrotingsjaar >= 2020 && form.begrotingsjaar <= 2035;
  const { errors, check } = useFormCheck({
    titel: !form.titel.trim() && 'Een titel moet ingevuld zijn.',
    instrument: !form.instrument_id && !zonderInstrument && 'Er moet een instrument gekozen zijn.',
    begrotingsjaar: !jaarOk && 'Het begrotingsjaar moet tussen 2020 en 2035 liggen.',
    budget: bedragFout(form.budget, 'Het budget'),
    gerealiseerd: bedragFout(form.gerealiseerd, 'Het gerealiseerde bedrag'),
    volgend_jaar_benodigd: bedragFout(form.volgend_jaar_benodigd, 'Het bedrag'),
    volgend_jaar_aangevraagd: bedragFout(form.volgend_jaar_aangevraagd, 'Het bedrag'),
  });

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (createMutation.isPending || updateMutation.isPending || !check()) return;
    if (periodeFout) {
      setError(periodeFout);
      return;
    }
    setError(null);
    const data = {
      // Empty is null, not undefined: a key left out means "unchanged" to the
      // backend, so an emptied field would keep its old value.
      type: form.type as OpdrachtType,
      titel: form.titel,
      beschrijving: form.beschrijving || null,
      begrotingsjaar: form.begrotingsjaar,
      budget: form.budget ? Number(form.budget) : null,
      gerealiseerd: form.gerealiseerd ? Number(form.gerealiseerd) : null,
      kostensoort: form.kostensoort ? (form.kostensoort as Kostensoort) : null,
      volgend_jaar_benodigd: form.volgend_jaar_benodigd ? Number(form.volgend_jaar_benodigd) : null,
      volgend_jaar_aangevraagd: form.volgend_jaar_aangevraagd ? Number(form.volgend_jaar_aangevraagd) : null,
      instrument_id: form.instrument_id || null,
      opdrachtnemer_eenheid_id: form.opdrachtnemer_eenheid_id || null,
      opdrachtgever_id: form.opdrachtgever_id || null,
      verantwoordelijke_id: form.verantwoordelijke_id || null,
      subsidieregeling: form.subsidieregeling || null,
      beschikking_nummer: form.beschikking_nummer || null,
      status: form.status as OpdrachtStatus,
      referentie: form.referentie || null,
      startdatum: form.startdatum || null,
      einddatum: form.einddatum || null,
    };

    try {
      if (isEdit && opdracht) {
        await updateMutation.mutateAsync({ id: opdracht.id, data: data as OpdrachtUpdate });
      } else {
        await createMutation.mutateAsync(data as OpdrachtCreate);
      }
      onClose();
    } catch {
      setError(isEdit ? 'De opdracht opslaan is niet gelukt.' : 'De opdracht aanmaken is niet gelukt.');
    }
  };

  const isSubsidie = form.type === OpdrachtType.SUBSIDIE;

  const formContent = (
    <nldd-form>
      <form noValidate onSubmit={handleSubmit}>
        <nldd-container gap="24">
        <Input
          label="Titel"
          type="text"
          value={form.titel}
          onChange={e => setForm(f => ({ ...f, titel: e.target.value }))}
          required
          autoFocus={!isEdit}
          error={errors.titel}
        />

        <nldd-container layout="grid" gap="16">
          <Select
            label="Type"
            required
            value={form.type}
            onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
            options={Object.entries(OPDRACHT_TYPE_LABELS).map(([v, l]) => ({ value: v, label: l }))}
          />
          <Select
            label="Status"
            value={form.status}
            onChange={e => setForm(f => ({ ...f, status: e.target.value }))}
            options={Object.entries(OPDRACHT_STATUS_LABELS).map(([v, l]) => ({ value: v, label: l }))}
          />
        </nldd-container>

        <nldd-container layout="grid" gap="16">
          <CreatableSelect
            label="Verantwoordelijke"
            value={form.verantwoordelijke_id}
            onChange={(value) => setForm(f => ({ ...f, verantwoordelijke_id: value }))}
            options={verantwoordelijkeOptions}
            placeholder="Kies verantwoordelijke..."
            onClear={() => setForm(f => ({ ...f, verantwoordelijke_id: '' }))}
          />
          <Input
            label="Einddatum"
            type="date"
            error={periodeFout}
            value={form.einddatum}
            onChange={e => setForm(f => ({ ...f, einddatum: e.target.value }))}
          />
          <Input
            label="Startdatum"
            type="date"
            value={form.startdatum}
            onChange={e => setForm(f => ({ ...f, startdatum: e.target.value }))}
          />
        </nldd-container>

        <RichTextFormField
          label="Beschrijving"
          value={form.beschrijving}
          onChange={(value) => setForm(f => ({ ...f, beschrijving: value }))}
          rows={3}
        />

        {/* Links */}
        <nldd-container layout="grid" gap="16">
          <CreatableSelect
            label="Instrument"
            required={!zonderInstrument}
            error={errors.instrument}
            value={form.instrument_id}
            onChange={(value) => setForm(f => ({ ...f, instrument_id: value }))}
            options={instrumentOptions}
            placeholder="Kies instrument..."
            onCreate={handleCreateInstrument}
            createLabel="Nieuw instrument"
          />
          <CreatableSelect
            label="Opdrachtnemer"
            value={form.opdrachtnemer_eenheid_id}
            onChange={(value) => setForm(f => ({ ...f, opdrachtnemer_eenheid_id: value }))}
            options={opdrachtnemerOptions}
            placeholder="Kies opdrachtnemer..."
            onCreate={handleCreateOpdrachtnemer}
            createLabel="Nieuwe organisatie"
            onClear={() => setForm(f => ({ ...f, opdrachtnemer_eenheid_id: '' }))}
          />
        </nldd-container>

        <nldd-container layout="grid" gap="16">
          <CreatableSelect
            label="Opdrachtgever"
            value={form.opdrachtgever_id}
            onChange={(value) => setForm(f => ({ ...f, opdrachtgever_id: value }))}
            options={opdrachtgeverOptions}
            placeholder="Kies opdrachtgever..."
            onClear={() => setForm(f => ({ ...f, opdrachtgever_id: '' }))}
          />
          <Input
            label="Referentie"
            type="text"
            value={form.referentie}
            onChange={e => setForm(f => ({ ...f, referentie: e.target.value }))}
            placeholder="Intern kenmerk"
          />
        </nldd-container>

        {/* Financial */}
        <nldd-form-section>
          <nldd-title slot="header" heading-level={3} text="Financieel" />
          <nldd-container layout="grid" gap="16">
            <Input
              label="Begrotingsjaar"
              type="number"
              value={form.begrotingsjaar}
              onChange={e => setForm(f => ({ ...f, begrotingsjaar: Number(e.target.value) }))}
              min={2020}
              max={2035}
              required
              error={errors.begrotingsjaar}
            />
            <Input
              label="Budget"
              type="number"
              value={form.budget}
              onChange={e => setForm(f => ({ ...f, budget: e.target.value }))}
              min={0}
              step="0.01"
              error={errors.budget}
            />
            <Input
              label="Gerealiseerd"
              type="number"
              value={form.gerealiseerd}
              onChange={e => setForm(f => ({ ...f, gerealiseerd: e.target.value }))}
              min={0}
              step="0.01"
              error={errors.gerealiseerd}
            />
          </nldd-container>
          <nldd-container layout="grid" gap="16" padding-top="16">
            <Select
              label="Kostensoort"
              value={form.kostensoort}
              onChange={e => setForm(f => ({ ...f, kostensoort: e.target.value }))}
              placeholder="-"
              options={Object.entries(KOSTENSOORT_LABELS).map(([v, l]) => ({ value: v, label: l }))}
            />
            <Input
              label="Volgend jaar benodigd"
              type="number"
              value={form.volgend_jaar_benodigd}
              onChange={e => setForm(f => ({ ...f, volgend_jaar_benodigd: e.target.value }))}
              min={0}
              step="0.01"
              error={errors.volgend_jaar_benodigd}
            />
            <Input
              label="Volgend jaar aangevraagd"
              type="number"
              value={form.volgend_jaar_aangevraagd}
              onChange={e => setForm(f => ({ ...f, volgend_jaar_aangevraagd: e.target.value }))}
              min={0}
              step="0.01"
              error={errors.volgend_jaar_aangevraagd}
            />
          </nldd-container>
        </nldd-form-section>

        {/* Subsidie-specific */}
        {isSubsidie && (
          <nldd-form-section>
            <nldd-title slot="header" heading-level={3} text="Subsidie-specifiek" />
            <nldd-container layout="grid" gap="16">
              <Input
                label="Subsidieregeling"
                type="text"
                value={form.subsidieregeling}
                onChange={e => setForm(f => ({ ...f, subsidieregeling: e.target.value }))}
              />
              <Input
                label="Beschikking nummer"
                type="text"
                value={form.beschikking_nummer}
                onChange={e => setForm(f => ({ ...f, beschikking_nummer: e.target.value }))}
              />
            </nldd-container>
          </nldd-form-section>
        )}

        {/* Node koppelingen (edit mode only) */}
        {isEdit && opdracht && (
          <nldd-form-section>
            <nldd-title slot="header" heading-level={3} text="Gekoppelde onderwerpen" />
            <nldd-container gap="12">
              {koppelingen.length > 0 && (
                <nldd-list appearance="box-tinted" dividers="never">
                  {koppelingen.map(k => (
                    <nldd-list-item key={k.id}>
                      {k.node_type && (
                        <>
                          <nldd-cell width="fit-content">
                            <Badge color={NODE_TYPE_COLORS[k.node_type as NodeType] ?? 'coolgray'} dot>
                              {NODE_TYPE_LABELS[k.node_type as NodeType] ?? k.node_type}
                            </Badge>
                          </nldd-cell>
                          <nldd-spacer-cell size="8" />
                        </>
                      )}
                      <nldd-text-cell text={k.node_title || k.node_id} overline={k.relatie_type ? OPDRACHT_NODE_RELATIE_LABELS[k.relatie_type] ?? k.relatie_type : undefined} />
                      <NlddIconButton
                        icon="trash"
                        variant="neutral-transparent"
                        size="sm"
                        accessibleLabel="Koppeling verwijderen"
                        onClick={() => handleRemoveKoppeling(k.id)}
                      />
                    </nldd-list-item>
                  ))}
                </nldd-list>
              )}
              {/* Wraps, with a floor for the node field: on a phone the three do
                  not fit next to each other and the field shrank to nothing. */}
              <nldd-container layout="wrap" gap="8" vertical-alignment="bottom">
                <nldd-container width="fit-content" min-width="220px" grow>
                  <CreatableSelect
                    label="Onderwerp"
                    value={newKoppelingNodeId}
                    onChange={setNewKoppelingNodeId}
                    options={nodeOptions}
                    placeholder="Zoek onderwerp..."
                    error={koppelingCheck.errors.node}
                    // Not `required`: this row sits in the form of the opdracht,
                    // and an empty one would keep that from being saved.
                    hideOptional
                  />
                </nldd-container>
                <nldd-container width="160px">
                  <Select
                    label="Relatie"
                    value={newKoppelingRelatie}
                    onChange={e => setNewKoppelingRelatie(e.target.value)}
                    options={Object.entries(OPDRACHT_NODE_RELATIE_LABELS).map(([value, label]) => ({ value, label }))}
                  />
                </nldd-container>
                <NlddButton
                  type="button"
                  startIcon="plus"
                  loading={addKoppeling.isPending}
                  onClick={handleAddKoppeling}
                  text="Voeg toe"
                />
              </nldd-container>
            </nldd-container>
          </nldd-form-section>
        )}

        {/* Error feedback */}
        {error && <nldd-banner variant="critical" size="sm" text={error} />}
        </nldd-container>
      </form>
    </nldd-form>
  );

  return (
    <>
      <Modal
        form
        open
        onClose={onClose}
        title={isEdit ? 'Opdracht bewerken' : 'Nieuwe opdracht'}
        dismissText="Annuleer"
        size="lg"
        {...(isEdit ? { placement: 'right' as const } : {})}
        footer={
          <FormModalFooter
            onSubmit={() => void handleSubmit()}
            submitLabel={isEdit ? 'Bewaar' : 'Maak aan'}
            isLoading={createMutation.isPending || updateMutation.isPending}
          />
        }
      >
        {formContent}
      </Modal>
      <NieuwInstrumentDialog
        key={instrumentDialog.seq}
        open={instrumentDialog.open}
        initialTitle={instrumentDialog.titel}
        onClose={() => setInstrumentDialog(d => ({ ...d, open: false, titel: '' }))}
        onCreated={(node: CorpusNode) => {
          // Seed the just-created instrument into the same cached list the
          // dropdown reads from, so its label shows immediately instead of
          // a blank field until useCreateNode's invalidation refetches.
          queryClient.setQueryData<CorpusNode[]>(
            queryKeys.nodes.list(NodeType.INSTRUMENT, undefined, 500),
            (prev) => (prev ? [...prev, node] : [node]),
          );
          setForm(f => ({ ...f, instrument_id: node.id }));
          setInstrumentDialog(d => ({ ...d, open: false, titel: '' }));
        }}
      />
    </>
  );
}
