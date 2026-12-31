import { useRef, useState, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePeople, useMergePersons } from '@/hooks/usePeople';
import { useAuth } from '@/contexts/AuthContext';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePermissions } from '@/hooks/usePermissions';
import { isPersonOnline, formatRelativeTime } from '@/utils/people';
import {
  formatFunctie,
  INITIATIEF_ROL_LABELS,
  LEAD_CONTACT_ROL_LABELS,
  OPDRACHT_CONTACT_ROL_LABELS,
  STAKEHOLDER_ROL_LABELS,
  type Person,
} from '@/types';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import {
  useRoles,
  usePersonRoleAssignments,
  useAssignRole,
  useRevokeRole,
} from '@/hooks/useRoles';
import type { PersonRoleAssignment } from '@/hooks/useRoles';
import {
  usePersonResourcePermissions,
  useRemovePersonResourcePermission,
} from '@/hooks/useResourcePermissions';
import type { PersonResourcePermission } from '@/hooks/useResourcePermissions';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { apiGet, apiPost } from '@/api/client';
import { queryKeys } from '@/hooks/queryKeys';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Modal } from '@/components/common/Modal';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Select } from '@/components/common/Select';

function AssignmentRow({
  assignment,
  onRevoke,
  revoking,
  canRevoke,
}: {
  assignment: PersonRoleAssignment;
  onRevoke: (id: string) => void;
  revoking: boolean;
  canRevoke: boolean;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const name = assignment.role_naam || assignment.role_id;
  const from = new Date(assignment.start_datum).toLocaleDateString('nl-NL');
  const period = assignment.eind_datum
    ? `${from} t/m ${new Date(assignment.eind_datum).toLocaleDateString('nl-NL')}`
    : `vanaf ${from}`;

  return (
    <nldd-list-item>
      <nldd-text-cell
        text={name}
        supporting-text={[assignment.organisatie_eenheid_naam, period].filter(Boolean).join(' · ')}
      />
      {canRevoke && (
        <nldd-cell width="fit-content">
          <NlddIconButton
            icon="trash"
            accessibleLabel={`${name} intrekken`}
            variant="neutral-transparent"
            onClick={() => setConfirmDelete(true)}
          />
          <ConfirmDialog
            open={confirmDelete}
            onClose={() => setConfirmDelete(false)}
            onConfirm={() => {
              onRevoke(assignment.id);
              setConfirmDelete(false);
            }}
            title="Rol intrekken?"
            confirmLabel="Trek rol in"
            cancelLabel="Behoud rol"
            variant="danger"
            loading={revoking}
          >
            {`De rol ${name} vervalt direct.`}
          </ConfirmDialog>
        </nldd-cell>
      )}
    </nldd-list-item>
  );
}

function PersonRolesPanel({
  personId,
}: {
  personId: string;
}) {
  const { person: authPerson } = useAuth();
  const { isSuperAdmin, hasSystemPermission, managesEenheid } = usePermissions();
  const isSelf = authPerson?.id === personId;
  const { data: assignments, isLoading } = usePersonRoleAssignments(personId);
  const { data: roles } = useRoles();
  const { data: orgUnits } = useOrganisatieFlat();
  const assignRole = useAssignRole();
  const revokeRole = useRevokeRole();

  const [showForm, setShowForm] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [startDatum, setStartDatum] = useState('');
  const [eindDatum, setEindDatum] = useState('');

  const startDatumRef = useRef<HTMLElement>(null);
  const eindDatumRef = useRef<HTMLElement>(null);
  useNlddEvent(startDatumRef, 'input', (e) => setStartDatum(eventValue(e)));
  useNlddEvent(eindDatumRef, 'input', (e) => setEindDatum(eventValue(e)));

  const selectedRole = roles?.find((r) => r.id === selectedRoleId);
  const isSystemLevel = selectedRole?.level === 'system';

  // Determine the caller's max role rank for filtering
  const myMaxRank = useMemo(() => {
    if (isSuperAdmin) return 999;
    const myRoleIds = authPerson?.roles?.map((r) => r.role_id) ?? [];
    return Math.max(0, ...(roles ?? []).filter((r) => myRoleIds.includes(r.id)).map((r) => r.rank));
  }, [isSuperAdmin, authPerson?.roles, roles]);

  // Offer only eenheden where the backend will accept the assignment: the
  // ones this person manages (and everything below), or all of them for a
  // system-wide role.
  const scopedOrgUnits = useMemo(() => {
    if (!orgUnits) return [];
    if (hasSystemPermission('people:assign_role')) return orgUnits;
    return orgUnits.filter((u) => managesEenheid(u.id));
  }, [orgUnits, hasSystemPermission, managesEenheid]);

  // Filter roles to those the user can assign (rank < myMaxRank)
  const assignableRoles = useMemo(() => {
    if (!roles) return [];
    if (isSuperAdmin) return roles;
    // System roles are super_admin-only; the backend refuses them otherwise.
    return roles.filter((r) => r.level !== 'system' && r.rank < myMaxRank);
  }, [roles, myMaxRank, isSuperAdmin]);

  const handleAssign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoleId) return;

    assignRole.mutate(
      {
        person_id: personId,
        role_id: selectedRoleId,
        organisatie_eenheid_id:
          isSystemLevel ? undefined : selectedOrgId || undefined,
        start_datum: startDatum || undefined,
        eind_datum: eindDatum || undefined,
      },
      {
        onSuccess: () => {
          setSelectedRoleId('');
          setSelectedOrgId('');
          setStartDatum('');
          setEindDatum('');
          setShowForm(false);
        },
      },
    );
  };

  const handleRevoke = (assignmentId: string) => {
    revokeRole.mutate(assignmentId);
  };

  if (isLoading) {
    return (
      <LoadingSpinner padding="32" />
    );
  }

  return (
    <nldd-container gap="12">
      <nldd-title size="display-6"><h3>Rollen</h3></nldd-title>
      {/* Current assignments table */}
      {assignments && assignments.length > 0 ? (
        <nldd-list type="form" appearance="box-tinted" accessible-label="Roltoewijzingen">
          {assignments.map((a) => {
            const roleRank = roles?.find((r) => r.id === a.role_id)?.rank ?? 0;
            // Stepping down from your own role is always allowed, except
            // super_admin; anyone else's role needs a higher rank.
            const canRevoke = isSelf
              ? a.role_id !== 'super_admin'
              : isSuperAdmin || roleRank < myMaxRank;
            return (
              <AssignmentRow
                key={a.id}
                assignment={a}
                onRevoke={handleRevoke}
                revoking={revokeRole.isPending}
                canRevoke={canRevoke}
              />
            );
          })}
        </nldd-list>
      ) : (
        <nldd-text size="sm" color="secondary"><p>Geen rollen.</p></nldd-text>
      )}

      {/* Add role button / form — directly after roles. Nobody but a
          super_admin assigns roles to themselves. */}
      {isSelf && !isSuperAdmin ? null : !showForm ? (
        <NlddButton
          text="Rol toewijzen"
          startIcon="plus"
          variant="neutral-transparent"
          size="sm"
          onClick={() => setShowForm(true)}
        />
      ) : (
        <nldd-form>
        <form onSubmit={handleAssign}>
          <nldd-container gap="12">
          <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="12">
            {/* Role selector */}
            <Select
              size="sm"
              label="Rol"
              value={selectedRoleId}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedRoleId(next);
                // Reset org when switching to system role
                const role = roles?.find((r) => r.id === next);
                if (role?.level === 'system') setSelectedOrgId('');
              }}
              placeholder="Kies een rol..."
              options={assignableRoles.map((role) => ({
                value: role.id,
                label: role.description ? `${role.naam} - ${role.description}` : role.naam,
              }))}
              required
            />

            {/* Org unit selector (hidden for system roles) */}
            {!isSystemLevel && (
              <Select
                size="sm"
                label="Organisatie-eenheid"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                placeholder="Kies een eenheid..."
                options={scopedOrgUnits.map((unit) => ({ value: unit.id, label: unit.naam }))}
                required={!!selectedRoleId}
              />
            )}

            {/* Start date */}
            <nldd-form-field label="Startdatum" optional>
              <nldd-date-field ref={startDatumRef} value={startDatum} size="sm" />
            </nldd-form-field>

            {/* End date */}
            <nldd-form-field label="Einddatum" optional>
              <nldd-date-field ref={eindDatumRef} value={eindDatum} size="sm" />
            </nldd-form-field>
          </nldd-container>

          <nldd-container layout="row" gap="8">
            <NlddButton
              type="submit"
              text="Toewijzen"
              startIcon="plus"
              size="sm"
              disabled={assignRole.isPending || !selectedRoleId}
            />
            <NlddButton
              type="button"
              text="Annuleren"
              variant="neutral-tinted"
              size="sm"
              onClick={() => {
                setShowForm(false);
                setSelectedRoleId('');
                setSelectedOrgId('');
                setStartDatum('');
                setEindDatum('');
              }}
            />
          </nldd-container>
          </nldd-container>
        </form>
        </nldd-form>
      )}

      {/* Resource permissions */}
      <PersonResourcePermissionsSection personId={personId} />
    </nldd-container>
  );
}

const RESOURCE_TYPE_LABELS: Record<string, string> = {
  corpus_node: 'Beleidsobject',
  initiatief: 'Initiatief',
  lead: 'Lead',
  casus: 'Casus',
  team: 'Team',
  opdracht: 'Opdracht',
};

function ResourcePermissionRow({
  rp,
  onRemove,
  removing,
}: {
  rp: PersonResourcePermission;
  onRemove: (id: string) => void;
  removing: boolean;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <nldd-list-item>
      <nldd-text-cell
        text={rp.resource_name}
        supporting-text={`${RESOURCE_TYPE_LABELS[rp.resource_type] || rp.resource_type} · ${rp.rol}`}
      />
      <nldd-cell width="fit-content">
        <NlddIconButton
          icon="trash"
          accessibleLabel={`Toegang tot ${rp.resource_name} verwijderen`}
          variant="neutral-transparent"
          onClick={() => setConfirmDelete(true)}
        />
        <ConfirmDialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => {
            onRemove(rp.id);
            setConfirmDelete(false);
          }}
          title="Toegang verwijderen?"
          confirmLabel="Verwijder toegang"
          cancelLabel="Behoud toegang"
          variant="danger"
          loading={removing}
        >
          {`De rol ${rp.rol} op ${rp.resource_name} vervalt direct.`}
        </ConfirmDialog>
      </nldd-cell>
    </nldd-list-item>
  );
}

/** Per resource type the roles the backend knows (`RESOURCE_ROLE_PERMISSIONS`); it refuses any other. */
const RESOURCE_ROLE_OPTIONS: Record<string, { value: string; label: string }[]> = Object.fromEntries(
  Object.entries({
    corpus_node: ['eigenaar', 'betrokken', 'adviseur', 'indiener'].map((rol) => [rol, STAKEHOLDER_ROL_LABELS[rol] ?? rol]),
    initiatief: Object.entries(INITIATIEF_ROL_LABELS),
    lead: ['opdrachtgever', 'contactpersoon', 'betrokken'].map((rol) => [rol, LEAD_CONTACT_ROL_LABELS[rol] ?? rol]),
    opdracht: Object.entries(OPDRACHT_CONTACT_ROL_LABELS),
  }).map(([type, rollen]) => [type, rollen.map(([value, label]) => ({ value, label }))]),
);

/** The address that is in use; `email` is the one the person was created with. */
const emailOf = (p: Person) => p.default_email || p.email || undefined;

const RESOURCE_TYPE_OPTIONS = [
  { value: 'corpus_node', label: 'Beleidsobject' },
  { value: 'initiatief', label: 'Initiatief' },
  { value: 'lead', label: 'Lead' },
  { value: 'opdracht', label: 'Opdracht' },
];

interface ResourceOption {
  id: string;
  label: string;
}

const RESOURCE_API_MAP: Record<string, { url: string; map: (item: Record<string, unknown>) => ResourceOption }> = {
  corpus_node: { url: '/api/nodes?limit=500', map: (n) => ({ id: n.id as string, label: n.title as string }) },
  initiatief: { url: '/api/initiatieven', map: (i) => ({ id: i.id as string, label: i.naam as string }) },
  lead: { url: '/api/leads?limit=500', map: (l) => ({ id: l.id as string, label: l.title as string }) },
  opdracht: { url: '/api/opdrachten', map: (o) => ({ id: o.id as string, label: o.titel as string }) },
};

function useResourceOptions(resourceType: string) {
  const config = RESOURCE_API_MAP[resourceType];
  const { data } = useQuery({
    queryKey: ['resource-options', resourceType],
    queryFn: () => apiGet<Record<string, unknown>[]>(config.url),
    enabled: !!config,
    staleTime: 60_000,
  });

  return useMemo(
    () => (data ?? []).map(config?.map ?? (() => ({ id: '', label: '' }))),
    [data, config],
  );
}

function PersonResourcePermissionsSection({ personId }: { personId: string }) {
  const { hasPermission } = usePermissions();
  const canManageRp = hasPermission('resource_permission:manage');
  const { data: perms } = usePersonResourcePermissions(personId);
  const removeRp = useRemovePersonResourcePermission(personId);
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);
  const [selectedResourceType, setSelectedResourceType] = useState('');
  const [selectedResourceId, setSelectedResourceId] = useState('');
  const [selectedRol, setSelectedRol] = useState('');

  const resourceOptions = useResourceOptions(selectedResourceType);

  const addPermission = useMutationWithError({
    mutationFn: (data: {
      resourceType: string;
      resourceId: string;
      person_id: string;
      rol: string;
    }) =>
      apiPost(
        `/api/resource-permissions/${data.resourceType}/${data.resourceId}`,
        { person_id: data.person_id, rol: data.rol },
      ),
    errorMessage: 'Fout bij toevoegen resource permissie',
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.admin.personResourcePermissions(personId),
      });
    },
  });

  const resetForm = () => {
    setSelectedResourceType('');
    setSelectedResourceId('');
    setSelectedRol('');
    setShowForm(false);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedResourceType || !selectedResourceId || !selectedRol) return;

    addPermission.mutate(
      {
        resourceType: selectedResourceType,
        resourceId: selectedResourceId,
        person_id: personId,
        rol: selectedRol,
      },
      { onSuccess: resetForm },
    );
  };

  const hasPerms = perms && perms.length > 0;

  return (
    <nldd-container gap="12">
      <nldd-divider />
      <nldd-title size="display-6"><h3>Resource permissies</h3></nldd-title>
      {hasPerms && (
        <nldd-list type="form" appearance="box-tinted" accessible-label="Resource permissies">
          {perms.map((rp) => (
            <ResourcePermissionRow
              key={rp.id}
              rp={rp}
              onRemove={(id) => removeRp.mutate(id)}
              removing={removeRp.isPending}
            />
          ))}
        </nldd-list>
      )}
      {!hasPerms && !showForm && (
        <nldd-text size="sm" color="secondary"><p>Geen resource permissies.</p></nldd-text>
      )}

      {!canManageRp ? null : !showForm ? (
        <NlddButton
          text="Resource permissie toevoegen"
          startIcon="plus"
          variant="neutral-transparent"
          size="sm"
          onClick={() => setShowForm(true)}
        />
      ) : (
        <nldd-form>
        <form onSubmit={handleAdd}>
          <nldd-container gap="12">
          <nldd-container layout="grid" column-count={1} gap="12">
            <Select
              size="sm"
              label="Resource type"
              value={selectedResourceType}
              onChange={(e) => {
                setSelectedResourceType(e.target.value);
                setSelectedResourceId('');
                setSelectedRol('');
              }}
              placeholder="Kies type..."
              options={RESOURCE_TYPE_OPTIONS}
              required
            />

            <Select
              size="sm"
              label="Resource"
              value={selectedResourceId}
              onChange={(e) => setSelectedResourceId(e.target.value)}
              placeholder={selectedResourceType ? 'Kies resource...' : 'Kies eerst type'}
              options={resourceOptions.map((opt) => ({ value: opt.id, label: opt.label }))}
              required
              disabled={!selectedResourceType}
            />

            <Select
              size="sm"
              label="Rol"
              value={selectedRol}
              onChange={(e) => setSelectedRol(e.target.value)}
              placeholder="Kies rol..."
              options={RESOURCE_ROLE_OPTIONS[selectedResourceType] ?? []}
              required
              disabled={!selectedResourceType}
            />
          </nldd-container>

          <nldd-container layout="row" gap="8">
            <NlddButton
              type="submit"
              text="Toevoegen"
              startIcon="plus"
              size="sm"
              disabled={
                addPermission.isPending ||
                !selectedResourceType ||
                !selectedResourceId ||
                !selectedRol
              }
            />
            <NlddButton
              type="button"
              text="Annuleren"
              variant="neutral-tinted"
              size="sm"
              onClick={resetForm}
            />
          </nldd-container>
          </nldd-container>
        </form>
        </nldd-form>
      )}
    </nldd-container>
  );
}

export function RoleManager() {
  const { person: authPerson } = useAuth();
  const { isSuperAdmin } = usePermissions();
  const { data: people, isLoading: loadingPeople, isLoadingError, refetch } = usePeople();
  const { data: roles, isLoading: loadingRoles } = useRoles();
  const [opened, setOpened] = useState<{ id: string; naam: string } | null>(null);
  const isPhone = useIsPhone();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [showMergeConfirm, setShowMergeConfirm] = useState(false);
  const merge = useMergePersons();
  const searchRef = useRef<HTMLElement>(null);
  const mergeTargetGroupRef = useRef<HTMLElement>(null);

  useNlddEvent(searchRef, 'input', (e) => setSearchQuery(eventValue(e)));

  const filteredPeople = useMemo(() => {
    if (!people) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return people;
    return people.filter(
      (p) =>
        p.naam.toLowerCase().includes(q) ||
        emailOf(p)?.toLowerCase().includes(q) ||
        (p.functie && p.functie.toLowerCase().includes(q)),
    );
  }, [people, searchQuery]);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (mergeTargetId === id) setMergeTargetId(null);
      } else {
        next.add(id);
        if (!mergeTargetId) setMergeTargetId(id);
      }
      return next;
    });
  };

  const selectedPeople = useMemo(
    () => (people ?? []).filter((p) => selectedIds.has(p.id)),
    [people, selectedIds],
  );

  useNlddEvent(mergeTargetGroupRef, 'change', (e) => {
    const id = eventValue(e);
    if (id) setMergeTargetId(id);
  });

  const handleMerge = async () => {
    if (!mergeTargetId || selectedIds.size < 2) return;
    const sourceIds = [...selectedIds].filter((id) => id !== mergeTargetId);
    try {
      await merge.mutateAsync({ sourceIds, targetId: mergeTargetId });
    } catch {
      return; // useMutationWithError shows the reason
    }
    setSelectedIds(new Set());
    setMergeTargetId(null);
    setShowMergeConfirm(false);
  };

  if (loadingPeople || loadingRoles) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De personen" onRetry={refetch} />;

  const empty = (
    <div slot="empty">
      <EmptyState
        icon="magnifier"
        title={searchQuery ? 'Geen personen gevonden' : 'Geen personen beschikbaar'}
        description={searchQuery ? 'Pas je zoekopdracht aan.' : undefined}
      />
    </div>
  );

  return (
    <nldd-container gap="16">
      <nldd-text size="sm" color="secondary">
        <p>
          Kies een persoon om rollen te bekijken, toe te wijzen of in te trekken.
          {!isPhone && roles && roles.length > 0 && (
            <> Beschikbare rollen: {roles.map((r) => r.naam).join(', ')}.</>
          )}
        </p>
      </nldd-text>

      {/* Search */}
      <nldd-search-field
        ref={searchRef}
        value={searchQuery}
        placeholder="Zoek op naam, e-mail of functie"
        accessible-label="Zoek personen"
      />

      {/* Merge bar: merging moves roles and placements, super_admin-only */}
      {isSuperAdmin && selectedIds.size >= (isPhone ? 1 : 2) && !showMergeConfirm && (
        <nldd-banner
          variant="accent"
          size="sm"
          text={selectedIds.size === 1 ? '1 persoon gekozen, kies er nog een' : `${selectedIds.size} personen geselecteerd`}
        >
          <div slot="actions">
            <NlddButton
              text="Samenvoegen"
              startIcon="git-merge"
              size="sm"
              disabled={selectedIds.size < 2}
              onClick={() => setShowMergeConfirm(true)}
            />
            <NlddButton
              text="Deselecteren"
              variant="neutral-transparent"
              size="sm"
              onClick={() => {
                setSelectedIds(new Set());
                setMergeTargetId(null);
              }}
            />
          </div>
        </nldd-banner>
      )}

      {/* Merge confirmation */}
      {showMergeConfirm && (
        <nldd-banner
          variant="warning"
          text="Welke persoon wil je behouden?"
          supporting-text="Alle referenties van de andere worden overgeheveld."
        >
          <nldd-radio-button-group
            ref={mergeTargetGroupRef}
            name="merge-target"
            accessible-label="Te behouden persoon"
          >
            {selectedPeople.map((p) => (
              <nldd-radio-button-field
                key={p.id}
                value={p.id}
                checked={mergeTargetId === p.id ? true : undefined}
                label={`${p.naam}${emailOf(p) ? ` (${emailOf(p)})` : ''}${p.functie ? ` - ${formatFunctie(p.functie)}` : ''}`}
              />
            ))}
          </nldd-radio-button-group>
          <div slot="actions">
            <NlddButton
              text={merge.isPending ? 'Samenvoegen...' : 'Bevestig samenvoegen'}
              startIcon="git-merge"
              variant="destructive"
              size="sm"
              disabled={merge.isPending || !mergeTargetId || selectedIds.size < 2}
              onClick={handleMerge}
            />
            <NlddButton
              text="Annuleren"
              variant="neutral-tinted"
              size="sm"
              disabled={merge.isPending}
              onClick={() => setShowMergeConfirm(false)}
            />
          </div>
        </nldd-banner>
      )}

      {isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Personen en roltoewijzingen">
          {filteredPeople.map((person) => (
            <NlddListItemButton
              key={person.id}
              onClick={() => setOpened({ id: person.id, naam: person.naam })}
            >
              <nldd-text-cell
                text={authPerson?.id === person.id ? `${person.naam} (jij)` : person.naam}
                supporting-text={[formatFunctie(person.functie), emailOf(person)].filter(Boolean).join(' · ') || undefined}
              />
              {isPersonOnline(person) && (
                <nldd-cell width="fit-content"><nldd-tag text="Nu actief" color="success" size="sm" /></nldd-cell>
              )}
              <nldd-spacer-cell size="8" />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemButton>
          ))}
          {empty}
        </nldd-list>
      ) : (
        /* `selectable` because the rows carry a selection checkbox: without it
           the table deliberately omits aria-selected, so assistive technology is
           not told about a selection state it would otherwise announce. */
        <nldd-table
          columns="48px minmax(140px,1fr) minmax(200px,1fr) 160px 140px"
          md-columns="48px 1fr 200px 140px"
          accessible-label="Personen en roltoewijzingen"
          selectable
        >
          <nldd-table-row slot="header">
            <nldd-text-cell />
            <nldd-text-cell text="Naam" />
            <nldd-text-cell text="E-mail" hide-below="md" />
            <nldd-text-cell text="Functie" hide-below="lg" />
            <nldd-text-cell text="Laatst actief" />
          </nldd-table-row>
          {filteredPeople.map((person) => (
            <PersonRow
              key={person.id}
              naam={person.naam}
              email={emailOf(person)}
              functie={person.functie}
              lastSeenAt={person.last_seen_at}
              isAgent={person.is_agent}
              isSelf={authPerson?.id === person.id}
              selected={selectedIds.has(person.id)}
              onToggleSelect={() => toggleSelected(person.id)}
              onOpen={() => setOpened({ id: person.id, naam: person.naam })}
            />
          ))}
          {empty}
        </nldd-table>
      )}

      <Modal
        open={!!opened}
        onClose={() => setOpened(null)}
        title={opened?.naam ?? 'Persoon'}
        placement="right"
        size="md"
        dismissText="Klaar"
      >
        {opened && (
          <nldd-container gap="24">
            {/* A phone row has no room for a checkbox; choosing whom to merge
                happens here instead. */}
            {isPhone && isSuperAdmin && (
              <NlddButton
                text={selectedIds.has(opened.id) ? 'Niet samenvoegen' : 'Kiezen om samen te voegen'}
                startIcon="git-merge"
                variant="secondary"
                onClick={() => {
                  toggleSelected(opened.id);
                  setOpened(null);
                }}
              />
            )}
            <PersonRolesPanel key={opened.id} personId={opened.id} />
          </nldd-container>
        )}
      </Modal>
    </nldd-container>
  );
}

function PersonRow({
  naam,
  email,
  functie,
  lastSeenAt,
  isAgent,
  isSelf,
  selected,
  onToggleSelect,
  onOpen,
}: {
  naam: string;
  email?: string;
  functie?: string;
  lastSeenAt?: string | null;
  isAgent?: boolean;
  isSelf: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
}) {
  const online = isPersonOnline({ last_seen_at: lastSeenAt, is_agent: isAgent });
  const checkboxRef = useRef<HTMLElement>(null);
  useNlddEvent(checkboxRef, 'change', onToggleSelect);

  return (
    // `selected` both highlights the row and, because the table is `selectable`,
    // drives its aria-selected.
    <nldd-table-row selected={selected ? true : undefined}>
      <nldd-cell width="full">
        <nldd-checkbox
          ref={checkboxRef}
          checked={selected ? true : undefined}
          accessible-label={`${naam} selecteren voor samenvoegen`}
        />
      </nldd-cell>
      <nldd-cell width="full">
        <NlddButton
          variant="neutral-transparent"
          size="sm"
          text={isSelf ? `${naam} (jij)` : naam}
          align="left"
          onClick={onOpen}
        />
      </nldd-cell>
      <nldd-text-cell text={email || '-'} color="secondary" hide-below="md" />
      <nldd-text-cell text={formatFunctie(functie) || '-'} color="secondary" hide-below="lg" />
      <nldd-cell width="full">
        {online ? (
          <nldd-tag text="Nu actief" color="success" size="sm" />
        ) : (
          <nldd-text size="sm" color="secondary"><p>{formatRelativeTime(lastSeenAt)}</p></nldd-text>
        )}
      </nldd-cell>
    </nldd-table-row>
  );
}
