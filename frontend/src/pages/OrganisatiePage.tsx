import { usePhoneAction } from '@/hooks/usePhoneAction';
import { useCallback, useRef, useState, useMemo } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { LoadError } from '@/components/common/LoadError';
import { Card } from '@/components/common/Card';
import { Select } from '@/components/common/Select';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { OrganisatieTree } from '@/components/organisatie/OrganisatieTree';
import { OrganisatieDetail, findPersonInGroup } from '@/components/organisatie/OrganisatieDetail';
import { OrganisatieForm } from '@/components/organisatie/OrganisatieForm';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Modal } from '@/components/common/Modal';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { ListTopBar } from '@/components/mobile/ListTopBar';
import { PersonContact } from '@/components/people/PersonContact';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { Icon } from '@/components/nldd/Icon';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  useOrganisatieEenheid,
  useOrganisatiePersonenRecursive,
  useOrganisatieTree,
  useCreateOrganisatieEenheid,
  useUpdateOrganisatieEenheid,
  useDeleteOrganisatieEenheid,
} from '@/hooks/useOrganisatie';
import { useAddPersonOrganisatie, usePersonOrganisaties } from '@/hooks/usePeople';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useLastValue } from '@/hooks/useLastValue';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { todayISO } from '@/utils/dates';
import type { OrganisatieEenheid, OrganisatieEenheidCreate, OrganisatieEenheidUpdate, Person } from '@/types';
import { formatOrganisatieType } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useMijnKringen } from '@/hooks/useSmoelenboek';

/** Reads `checked` off an nldd-checkbox-field's `change` detail. */
function checkedValue(event: Event): boolean {
  return Boolean((event as CustomEvent<{ checked?: boolean }>).detail?.checked);
}

function HistorischCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(checkedValue(e)), [onChange]));
  return <nldd-checkbox-field ref={ref} label="Historisch" checked={orUndef(checked)} />;
}

function HeleOverheidCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(checkedValue(e)), [onChange]));
  return <nldd-checkbox-field ref={ref} label="Hele overheid" checked={orUndef(checked)} />;
}

/** The organisatie tree search field: `nldd-search-field` with its `input` event bridged to React. */
function OrganisatieSearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-search-field
      ref={ref}
      value={value}
      placeholder="Zoek organisatie of afkorting..."
      accessible-label="Zoek organisatie of afkorting"
    />
  );
}

export function OrganisatiePage() {
  const { hasAnyPermission, isSuperAdmin } = usePermissions();
  const isPhone = useIsPhone();
  const canCreateEenheid = hasAnyPermission('org:create', 'org:manage');
  // The open eenheid is in the URL. Beside the tree it replaces the address;
  // on a phone it is a sheet, and opening one is a step the back button undoes.
  const sheet = useUrlSheet();
  const selectedId = sheet.params.get('eenheid');
  const setSelectedId = (id: string) => {
    if (isPhone) sheet.push('eenheid', id);
    else sheet.replace({ eenheid: id, persoon: null });
  };
  const personId = isPhone && selectedId ? sheet.params.get('persoon') : null;
  const shownId = useLastValue(selectedId);
  const { data: shownEenheid } = useOrganisatieEenheid(shownId ?? null);
  const { data: shownGroup } = useOrganisatiePersonenRecursive(shownId ?? null);
  const shownPerson = personId && shownGroup ? findPersonInGroup(shownGroup, personId) : undefined;
  const [showForm, setShowForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editData, setEditData] = useState<OrganisatieEenheid | null>(null);
  const [defaultParentId, setDefaultParentId] = useState<string | null>(null);

  // Person form state
  const [showPersonForm, setShowPersonForm] = useState(false);
  const [editPerson, setEditPerson] = useState<Person | null>(null);
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);

  // Boom-zoek + filters
  const [searchTerm, setSearchTerm] = useState('');
  const [includeHistorisch, setIncludeHistorisch] = useState(false);
  const [bronFilter, setBronFilter] = useState<'alle' | 'handmatig' | 'tooi' | 'scrape'>('alle');
  // Members of a circle start with only their circle's units; the rest of
  // government stays one click away.
  const { data: mijnKringen = [] } = useMijnKringen();
  const kringEenheden = useMemo(
    () => new Set(mijnKringen.flatMap((k) => k.eenheid_ids)),
    [mijnKringen],
  );
  const [heleOverheid, setHeleOverheid] = useState(false);
  const alleenKring = kringEenheden.size > 0 && !heleOverheid;

  const { data: tree = [], isLoading, isLoadingError, refetch } = useOrganisatieTree(includeHistorisch);
  const { currentPerson } = useCurrentPerson();
  const { data: ownPlacements = [] } = usePersonOrganisaties(
    currentPerson?.id ?? null,
  );

  // Default-open: pad van root naar elk eigen-organisatie-id van de gebruiker.
  // Met 1900+ nodes is alles dicht onhanteerbaar; je eigen ministerie hoort
  // wel als entrypoint open te staan. We pakken alle actieve placements
  // (functietitel-rollen onder een eenheid) van currentPerson.
  const expandedByDefaultIds = useMemo(() => {
    const eigenIds = new Set(ownPlacements.map((p) => p.organisatie_eenheid_id));
    if (alleenKring) for (const id of kringEenheden) eigenIds.add(id);
    if (eigenIds.size === 0) return new Set<string>();
    const open = new Set<string>();
    const walk = (nodes: typeof tree, ancestors: string[]): boolean => {
      let touched = false;
      for (const n of nodes) {
        const path = [...ancestors, n.id];
        const hitChild = walk(n.children, path);
        if (eigenIds.has(n.id) || hitChild) {
          // Open alle ancestors plus de matchende node zelf, zodat children
          // van de eigen-org zichtbaar worden zonder dat de eigen-org per
          // se hoeft te worden geklikt.
          for (const aid of path) open.add(aid);
          touched = true;
        }
      }
      return touched;
    };
    walk(tree, []);
    return open;
  }, [tree, ownPlacements, alleenKring, kringEenheden]);

  // Filter de boom op zoekterm + bron: een node blijft staan als hijzelf
  // matcht OF een afstammeling matcht. Synthetische groepen worden altijd
  // getoond als ze matchende children hebben (anders wordt de tree-structuur
  // onnavigeerbaar).
  const filteredTree = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const matchesBron = (bron: string | null | undefined): boolean => {
      if (bronFilter === 'alle') return true;
      if (bronFilter === 'scrape')
        return bron === 'organogram_scrape' || bron === 'fcc_import';
      if (bronFilter === 'tooi') return bron === 'tooi';
      return bron === 'handmatig';
    };
    const matches = (n: (typeof tree)[number]): boolean => {
      // Synthetische groepen: tonen als ze matchende children hebben
      if (n.bron === 'synthetisch') return n.children.some(matches);
      // Outside the circle a unit only shows as the path to one inside it.
      if (alleenKring && !kringEenheden.has(n.id)) return n.children.some(matches);
      const termMatch =
        !term ||
        n.naam.toLowerCase().includes(term) ||
        (n.afkorting?.toLowerCase().includes(term) ?? false);
      const bronMatch = matchesBron(n.bron);
      const self = termMatch && bronMatch;
      const child = n.children.some(matches);
      return self || child;
    };
    const filter = (nodes: typeof tree): typeof tree =>
      nodes
        .filter(matches)
        .map((n) => ({ ...n, children: filter(n.children) }));
    return filter(tree);
  }, [tree, searchTerm, bronFilter, alleenKring, kringEenheden]);
  const createMutation = useCreateOrganisatieEenheid();
  const updateMutation = useUpdateOrganisatieEenheid();
  const deleteMutation = useDeleteOrganisatieEenheid();
  const addPlacementMutation = useAddPersonOrganisatie();
  const { handleSubmit: handlePersonFormSubmit, isPending: isPersonPending } = usePersonFormSubmit(
    () => {
      setShowPersonForm(false);
      setCreatedApiKey(null);
    },
    (person) => {
      if (person.api_key && person.is_agent) {
        setCreatedApiKey(person.api_key);
        setEditPerson(person);
      }
    },
  );

  const handleAdd = (parentId: string | null) => {
    setEditData(null);
    setDefaultParentId(parentId);
    setShowForm(true);
  };

  const handleEdit = () => {
    // Not from the tree: that leaves out an eenheid that has ended.
    if (!selectedId || shownEenheid?.id !== selectedId) return;
    setEditData(shownEenheid);
    setDefaultParentId(null);
    setShowForm(true);
  };

  const handleDelete = () => {
    if (!selectedId) return;
    deleteMutation.mutate(selectedId, {
      onSuccess: () => sheet.close('eenheid', 'persoon'),
      onSettled: () => setConfirmDelete(false),
    });
  };

  const handleFormSubmit = (data: OrganisatieEenheidCreate | OrganisatieEenheidUpdate) => {
    if (editData) {
      updateMutation.mutate(
        { id: editData.id, data: data as OrganisatieEenheidUpdate },
        { onSuccess: () => setShowForm(false) },
      );
    } else {
      createMutation.mutate(data as OrganisatieEenheidCreate, {
        onSuccess: (created) => {
          setShowForm(false);
          // Outside the circle the shortened tree would leave it out.
          if (alleenKring && !(created.parent_id && kringEenheden.has(created.parent_id))) {
            setHeleOverheid(true);
          }
          setSelectedId(created.id);
        },
      });
    }
  };

  // Person handlers
  const [defaultIsAgent, setDefaultIsAgent] = useState(false);

  const handleAddPerson = () => {
    setEditPerson(null);
    setDefaultIsAgent(false);
    setShowPersonForm(true);
  };

  const handleAddAgent = () => {
    setEditPerson(null);
    setDefaultIsAgent(true);
    setShowPersonForm(true);
  };

  const handleEditPerson = (person: Person) => {
    setEditPerson(person);
    setShowPersonForm(true);
  };

  const handleDragStartPerson = (e: React.DragEvent, person: Person) => {
    e.dataTransfer.setData('application/person-id', person.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropPerson = (personId: string, targetNodeId: string) => {
    addPlacementMutation.mutate({
      personId,
      data: {
        organisatie_eenheid_id: targetNodeId,
        dienstverband: 'in_dienst',
        start_datum: todayISO(),
      },
    });
  };

  usePhoneAction(canCreateEenheid ? 'Eenheid toevoegen' : undefined, () => handleAdd(null));

  if (isLoading) {
    return <LoadingSpinner padding="48" />;
  }
  if (isLoadingError) return <LoadError what="De organisatie" singular onRetry={refetch} />;

  const isEmpty = tree.length === 0;

  const filters = (
    <>
      {kringEenheden.size > 0 && (
        <HeleOverheidCheckbox checked={heleOverheid} onChange={setHeleOverheid} />
      )}
      <HistorischCheckbox checked={includeHistorisch} onChange={setIncludeHistorisch} />
    </>
  );
  const bronSelect = (
    <Select
      value={bronFilter}
      onChange={(e) => setBronFilter(e.target.value as typeof bronFilter)}
      // `title` is a tooltip, not a name: a screen reader
      // announces the select as unlabelled and reads only the
      // selected option, so "Alleen TOOI" arrives without
      // anything saying what it filters.
      {...(isPhone ? { label: 'Bron', compact: true } : { 'aria-label': 'Filter op bron' })}
      options={[
        { value: 'alle', label: 'Alle bronnen' },
        { value: 'handmatig', label: 'Alleen handmatig' },
        { value: 'tooi', label: 'Alleen TOOI' },
        { value: 'scrape', label: 'Alleen scrape/import' },
      ]}
    />
  );
  const treeView = (
    <OrganisatieTree
      tree={filteredTree}
      selectedId={selectedId}
      onSelect={setSelectedId}
      // On a phone adding below an eenheid is in the menu of that eenheid; a
      // plus on every row takes the width the names need.
      onAdd={canCreateEenheid && !isPhone ? handleAdd : undefined}
      onDropPerson={handleDropPerson}
      searchTerm={searchTerm}
      expandedByDefaultIds={expandedByDefaultIds}
    />
  );
  const detail = (id: string) => (
    <OrganisatieDetail
      selectedId={id}
      onEdit={handleEdit}
      onDelete={() => setConfirmDelete(true)}
      onAddChild={() => handleAdd(id)}
      onAddPerson={handleAddPerson}
      onAddAgent={handleAddAgent}
      onEditPerson={handleEditPerson}
      onOpenPerson={isPhone ? (person) => sheet.push('persoon', person.id) : undefined}
      onDragStartPerson={handleDragStartPerson}
      onDropPerson={handleDropPerson}
    />
  );

  return (
    <nldd-container gap={isPhone ? '12' : '24'}>
      {/* Page header */}
      {!isPhone && (
        <nldd-toolbar accessible-label="Organisatieacties">
          {/* nldd-lint-disable-next-line toolbar-item-needs-overflow -- a sentence of explanation, not an action */}
          <nldd-toolbar-item slot="start" priority={1}>
            <nldd-text color="secondary">
              <p>Beheer de organisatiestructuur: Ministerie, DG, Directie, Afdeling, Team.</p>
            </nldd-text>
          </nldd-toolbar-item>
          {canCreateEenheid && (
            <nldd-toolbar-item slot="end">
              <NlddButton startIcon="plus" onClick={() => handleAdd(null)} text="Eenheid toevoegen" />
              <nldd-menu-item slot="overflow" text="Eenheid toevoegen" icon="plus" />
            </nldd-toolbar-item>
          )}
        </nldd-toolbar>
      )}

      {isEmpty ? (
        <EmptyState
          icon="apartment-building"
          title="Nog geen organisatie-eenheden"
          description="Begin met het opzetten van de organisatiestructuur door een top-niveau eenheid toe te voegen."
          action={
            canCreateEenheid && (
              <NlddButton variant="primary" onClick={() => handleAdd(null)} text="Eerste eenheid aanmaken" />
            )
          }
        />
      ) : isPhone ? (
        <>
          <ListTopBar
            search={searchTerm}
            onSearch={setSearchTerm}
            placeholder="Zoek organisatie"
            activeFilters={[heleOverheid, includeHistorisch, bronFilter !== 'alle'].filter(Boolean).length}
            filters={
              <>
                {filters}
                {bronSelect}
              </>
            }
          />
          {treeView}
          <Modal
            open={!!selectedId}
            onClose={() => sheet.close('eenheid', 'persoon')}
            title={shownPerson?.naam ?? shownEenheid?.naam ?? ''}
            entityLabel={!shownPerson && shownEenheid ? formatOrganisatieType(shownEenheid.type) : undefined}
            backLabel={shownPerson ? shownEenheid?.naam : undefined}
            onBack={shownPerson ? () => sheet.back('persoon') : undefined}
            placement="right"
            toolbar={
              shownPerson ? (
                <NlddIconButton
                  slot="toolbar"
                  icon="pencil"
                  accessibleLabel="Bewerken"
                  onClick={() => handleEditPerson(shownPerson)}
                />
              ) : (
                shownEenheid && (
                  <ActionMenu
                    slot="toolbar"
                    accessibleLabel={`Acties voor ${shownEenheid.naam}`}
                    actions={[
                      { text: 'Persoon toevoegen', icon: 'person', onSelect: handleAddPerson },
                      ...(isSuperAdmin
                        ? [{ text: 'Agent toevoegen', icon: 'sparkles', onSelect: handleAddAgent }]
                        : []),
                      ...(canCreateEenheid
                        ? [
                            { text: 'Subeenheid toevoegen', icon: 'plus', onSelect: () => handleAdd(shownEenheid.id) },
                            { text: 'Bewerken', icon: 'pencil', onSelect: handleEdit },
                            { text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setConfirmDelete(true) },
                          ]
                        : []),
                    ]}
                  />
                )
              )
            }
          >
            {shownPerson ? (
              <PersonContact key={shownPerson.id} person={shownPerson} showPlacementActions />
            ) : (
              shownId && detail(shownId)
            )}
          </Modal>
        </>
      ) : (
        <nldd-container layout="wrap" gap="24" vertical-alignment="top">
          <nldd-container grow width="240px">
          {/* Left panel: Tree */}
          <Card>
            <nldd-container gap="8" padding="8">
              <OrganisatieSearchField value={searchTerm} onChange={setSearchTerm} />
              <nldd-container layout="row" width="full" gap="8" horizontal-alignment="right" vertical-alignment="center" padding-inline="4">
                {filters}
                <nldd-container width="160px">{bronSelect}</nldd-container>
              </nldd-container>
              {treeView}
            </nldd-container>
          </Card>

          </nldd-container>

          {/* Right panel: Detail */}
          <nldd-container grow width="480px">
            {selectedId ? (
              <nldd-box background="base">
                <nldd-container padding="24">{detail(selectedId)}</nldd-container>
              </nldd-box>
            ) : (
              <Card>
                <nldd-container gap="12" padding="48" horizontal-alignment="center">
                  <Icon name="apartment-building" size="32" color="secondary" />
                  <nldd-text size="sm" color="secondary" horizontal-alignment="center">
                    <p>Selecteer een eenheid in de boomstructuur.</p>
                  </nldd-text>
                </nldd-container>
              </Card>
            )}
          </nldd-container>
        </nldd-container>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        title="Eenheid verwijderen"
        confirmLabel="Verwijderen"
        variant="danger"
        loading={deleteMutation.isPending}
      >
        {`Weet je zeker dat je ${shownEenheid?.naam ?? 'deze eenheid'} wilt verwijderen?`}
      </ConfirmDialog>

      {/* Create/Edit org form */}
      <OrganisatieForm
        open={showForm}
        onClose={() => setShowForm(false)}
        onSubmit={handleFormSubmit}
        isLoading={createMutation.isPending || updateMutation.isPending}
        editData={editData}
        defaultParentId={defaultParentId}
      />

      {/* Create/Edit person form */}
      <PersonEditForm
        open={showPersonForm}
        onClose={() => {
          setShowPersonForm(false);
          setCreatedApiKey(null);
        }}
        onSubmit={handlePersonFormSubmit}
        isLoading={isPersonPending}
        editData={editPerson}
        defaultIsAgent={defaultIsAgent}
        defaultOrgEenheidId={selectedId || undefined}
        createdApiKey={createdApiKey}
      />
    </nldd-container>
  );
}
