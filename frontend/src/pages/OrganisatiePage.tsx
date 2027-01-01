import { useCallback, useRef, useState, useMemo } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { LoadError } from '@/components/common/LoadError';
import { DetailVenster } from '@/components/common/DetailVenster';
import { titleOf } from '@/components/common/vorigVenster';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { OrganisatieTree } from '@/components/organisatie/OrganisatieTree';
import { OrganisatieDetail } from '@/components/organisatie/OrganisatieDetail';
import { OrganisatieForm } from '@/components/organisatie/OrganisatieForm';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { PlaatsingModal } from '@/components/people/PlaatsingModal';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  useMijnOrganisaties,
  useOrganisatieEenheid,
  useOrganisatieTree,
  useCreateOrganisatieEenheid,
  useUpdateOrganisatieEenheid,
  useDeleteOrganisatieEenheid,
} from '@/hooks/useOrganisatie';
import { usePerson, usePersonOrganisaties } from '@/hooks/usePeople';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useLastValue } from '@/hooks/useLastValue';
import { leaveKolom, useKolom } from '@/hooks/useKolom';
import { useUnderDetails } from '@/hooks/useUnderDetails';
import { useUIStore } from '@/store/ui';
import { EigenOfAlles } from '@/components/organisatie/EigenOfAlles';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import type { OrganisatieEenheid, OrganisatieEenheidTreeNode, OrganisatieEenheidCreate, OrganisatieEenheidUpdate, Person } from '@/types';
import { formatOrganisatieType } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useMijnKringen } from '@/hooks/useSmoelenboek';
import { PageToolbar } from '@/components/common/PageToolbar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { activeValue } from '@/utils/activeFilters';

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
  return <nldd-checkbox-field ref={ref} label="Ook beëindigde" checked={orUndef(checked)} />;
}

const BRON_OPTIONS = [
  { value: 'alle', label: 'Alle bronnen' },
  { value: 'handmatig', label: 'Zelf ingevoerd' },
  { value: 'tooi', label: 'Overheidsregister (TOOI)' },
  { value: 'scrape', label: 'Andere bronnen' },
];

/** What is above this one in the tree, from the top down. */
function pathTo(nodes: OrganisatieEenheidTreeNode[], id: string | null): OrganisatieEenheidTreeNode[] {
  const walk = (list: OrganisatieEenheidTreeNode[], above: OrganisatieEenheidTreeNode[]): OrganisatieEenheidTreeNode[] | null => {
    for (const node of list) {
      const found = node.id === id ? above : walk(node.children, [...above, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(nodes, []) ?? [];
}

export function OrganisatiePage() {
  const { hasPermission, hasAnyPermission, isSuperAdmin } = usePermissions();
  const isPhone = useIsPhone();
  const canCreateEenheid = hasAnyPermission('org:create', 'org:manage');
  // The open eenheid is in the URL, and opening one is a step the back button undoes.
  const sheet = useUrlSheet();
  const selectedId = sheet.params.get('eenheid');
  const mayOpen = useUnderDetails(!!selectedId);
  const kolom = useKolom();
  // Beside the tree it is a choice in the page, over the tree a step further.
  const setSelectedId = (id: string) =>
    kolom ? leaveKolom(() => sheet.replace({ eenheid: id })) : sheet.push('eenheid', id);
  const shownId = useLastValue(selectedId);
  const { data: shownEenheid, isLoading: eenheidLoading } = useOrganisatieEenheid(shownId ?? null);
  const [showForm, setShowForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [teamVoor, setTeamVoor] = useState<string | null>(null);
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
  // Members of a circle start with the units of their circle and of the
  // organisations they belong to; the rest of government is one click away.
  const { data: mijnKringen = [] } = useMijnKringen();
  const kringEenheden = useMemo(
    () => new Set(mijnKringen.flatMap((k) => k.eenheid_ids)),
    [mijnKringen],
  );
  // Where I work and who employs me, such as an agency that lent me out.
  const { data: mijnOrganisaties = [] } = useMijnOrganisaties();
  const eigenEenheden = useMemo(
    () => new Set([...kringEenheden, ...mijnOrganisaties.flatMap((o) => o.eenheid_ids)]),
    [kringEenheden, mijnOrganisaties],
  );
  const { heleOverheid, setHeleOverheid } = useUIStore();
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
    if (eigenIds.size === 0 && !alleenKring) return new Set<string>();
    const open = new Set<string>();
    const walk = (nodes: typeof tree, ancestors: string[], boven?: string): boolean => {
      let touched = false;
      for (const n of nodes) {
        const path = [...ancestors, n.id];
        const hitChild = walk(n.children, path, n.id);
        // Of the own organisations only the top: open at every level, the first
        // one pushed the next off the screen.
        const top = alleenKring && eigenEenheden.has(n.id) && !(boven && eigenEenheden.has(boven));
        if (eigenIds.has(n.id) || top || hitChild) {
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
  }, [tree, ownPlacements, alleenKring, eigenEenheden]);

  // Filter de boom op zoekterm + bron: een node blijft staan als hijzelf
  // matcht OF een afstammeling matcht. Synthetische groepen worden altijd
  // getoond als ze matchende children hebben (anders wordt de tree-structuur
  // onnavigeerbaar).
  const { filteredTree, verder } = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const matchesBron = (bron: string | null | undefined): boolean => {
      if (bronFilter === 'alle') return true;
      if (bronFilter === 'scrape')
        return bron === 'organogram_scrape' || bron === 'fcc_import';
      if (bronFilter === 'tooi') return bron === 'tooi';
      return bron === 'handmatig';
    };
    const filterTree = (alleenEigen: boolean) => {
    const matches = (n: (typeof tree)[number]): boolean => {
      // Synthetische groepen: tonen als ze matchende children hebben
      if (n.bron === 'synthetisch') return n.children.some(matches);
      // Outside the own organisations a unit only shows as the path to one inside them.
      if (alleenEigen && !eigenEenheden.has(n.id)) return n.children.some(matches);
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
    };
    const eigen = filterTree(alleenKring);
    // Nothing there: the search goes on in the rest by itself.
    const rest = alleenKring && term && eigen.length === 0 ? filterTree(false) : [];
    return rest.length > 0 ? { filteredTree: rest, verder: true } : { filteredTree: eigen, verder: false };
  }, [tree, searchTerm, bronFilter, alleenKring, eigenEenheden]);
  const pad = useMemo(() => pathTo(tree, shownId ?? null), [tree, shownId]);
  // What is open is in view in the tree, also after following a link.
  const openIds = useMemo(() => new Set([...expandedByDefaultIds, ...pad.map((node) => node.id)]), [expandedByDefaultIds, pad]);
  const createMutation = useCreateOrganisatieEenheid();
  const updateMutation = useUpdateOrganisatieEenheid();
  const deleteMutation = useDeleteOrganisatieEenheid();
  // Someone dragged to a team: asks how they work there before it is done.
  const [dropped, setDropped] = useState<{ personId: string; eenheidId: string } | null>(null);
  const { data: droppedPerson } = usePerson(dropped?.personId ?? null);
  const { data: droppedEenheid } = useOrganisatieEenheid(dropped?.eenheidId ?? null);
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
      onSuccess: () => sheet.close('eenheid'),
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
          if (alleenKring && !(created.parent_id && eigenEenheden.has(created.parent_id))) {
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

  const handleDragStartPerson = (e: React.DragEvent, personId: string) => {
    e.dataTransfer.setData('application/person-id', personId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropPerson = (personId: string, targetNodeId: string) => {
    setDropped({ personId, eenheidId: targetNodeId });
  };

  if (isLoading) {
    return <LoadingSpinner padding="48" />;
  }
  if (isLoadingError) return <LoadError what="De organisatie" singular onRetry={refetch} />;

  const isEmpty = tree.length === 0;

  const bronSelect = (
    <FilterSelect label="Bron" value={bronFilter} onChange={(v) => setBronFilter(v as typeof bronFilter)} options={BRON_OPTIONS} />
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
      expandedByDefaultIds={openIds}
    />
  );
  return (
    <nldd-container gap={isPhone ? '12' : '24'}>
      <PageToolbar
        {...(isEmpty ? {} : {
          search: { value: searchTerm, onChange: setSearchTerm, label: 'Zoek in eenheden' },
          filters: <>{bronSelect}<HistorischCheckbox checked={includeHistorisch} onChange={setIncludeHistorisch} /></>,
          active: [
            ...activeValue('Bron', bronFilter === 'alle' ? '' : bronFilter, () => setBronFilter('alle'), BRON_OPTIONS),
            ...(includeHistorisch ? [{ text: 'Ook beëindigde', onClear: () => setIncludeHistorisch(false) }] : []),
          ],
        })}
        add={canCreateEenheid && { text: 'Nieuwe eenheid', onClick: () => handleAdd(null) }}
      />

      {kringEenheden.size > 0 && !isEmpty && <EigenOfAlles verder={verder} />}

      {isEmpty ? (
        <EmptyState
          icon="apartment-building"
          title="Nog geen eenheden"
          description="Begin bovenaan, bijvoorbeeld met een ministerie. Daaronder hang je de rest."
          action={
            canCreateEenheid && (
              <NlddButton variant="primary" onClick={() => handleAdd(null)} text="Eerste eenheid toevoegen" />
            )
          }
        />
      ) : filteredTree.length > 0 ? (
        treeView
      ) : (
        <LijstLeeg wat="eenheden" gefilterd />
      )}

      <DetailVenster
        id={selectedId}
        open={kolom ? !!selectedId : mayOpen}
        kolom={kolom}
        onClose={() => sheet.close('eenheid')}
        terugNaar={sheet.from ? titleOf(sheet.from) : undefined}
        onTerug={() => sheet.back('eenheid')}
        soort={shownEenheid ? formatOrganisatieType(shownEenheid.type) : 'Eenheid'}
        titel={shownEenheid?.naam}
        laden={eenheidLoading}
        link={`/organisatie?eenheid=${shownId}`}
        onBewerken={canCreateEenheid ? handleEdit : undefined}
        toevoegen={[
          { text: 'Persoon', icon: 'person', onSelect: handleAddPerson },
          ...(canCreateEenheid && shownId ? [{ text: 'Subeenheid', icon: 'building', onSelect: () => handleAdd(shownId) }] : []),
          ...(hasPermission('org:manage') && shownId ? [{ text: 'Mattermost-team', icon: 'message-rectangle-text', onSelect: () => setTeamVoor(shownId) }] : []),
          ...(isSuperAdmin ? [{ text: 'Agent', icon: 'sparkles', onSelect: handleAddAgent }] : []),
        ]}
        onVerwijderen={canCreateEenheid ? () => setConfirmDelete(true) : undefined}
      >
        {shownEenheid && (
          <OrganisatieDetail
            eenheid={shownEenheid}
            canEdit={canCreateEenheid}
            erboven={pad}
            onOpen={setSelectedId}
            teamKoppelen={teamVoor === shownEenheid.id}
            onTeamGekoppeld={() => setTeamVoor(null)}
            onDragStartPerson={isPhone ? undefined : handleDragStartPerson}
            onDropPerson={handleDropPerson}
          />
        )}
      </DetailVenster>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        title="Eenheid verwijderen"
        confirmLabel="Verwijder eenheid"
        cancelLabel="Behoud eenheid"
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

      {dropped && droppedPerson && droppedEenheid && (
        <PlaatsingModal open onClose={() => setDropped(null)} person={droppedPerson} eenheid={droppedEenheid} />
      )}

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
