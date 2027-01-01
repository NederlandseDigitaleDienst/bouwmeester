import { useState, useCallback, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePermissions } from '@/hooks/usePermissions';
import { ViewToggle } from '@/components/common/ViewToggle';
import type { ViewToggleOption } from '@/components/common/ViewToggle';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { NodeList } from '@/components/nodes/NodeList';
import { NodeCreateForm } from '@/components/nodes/NodeCreateForm';
import { exportArchimateUrl, exportCorpusUrl, exportEdgesUrl, exportNodesUrl } from '@/api/import-export';
import { FilterSelect, FilterSlot } from '@/components/common/FilterSelect';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { activeValues } from '@/utils/activeFilters';
import { CorpusGraph } from '@/components/graph/CorpusGraph';
import { CorpusMatrix } from '@/components/graph/CorpusMatrix';
import {
  ChoiceGroup,
  FilterGroup,
} from '@/components/common/FilterOptions';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import { NodeType } from '@/types';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useGraphView } from '@/hooks/useGraph';
import { useSearchParamInput } from '@/hooks/useSearchParamInput';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { PageToolbar } from '@/components/common/PageToolbar';

type ViewMode = 'list' | 'graph' | 'matrix';

const VIEW_OPTIONS: ViewToggleOption<ViewMode>[] = [
  { value: 'list', label: 'Lijst', icon: 'bullet-list' },
  { value: 'graph', label: 'Netwerk', icon: 'git-fork' },
  { value: 'matrix', label: 'Matrix', icon: 'square-grid-3x3' },
];

const EXPORT_ACTIONS: MenuAction[] = [
  { text: 'Onderwerpen downloaden als CSV', icon: 'download', href: exportNodesUrl() },
  { text: 'Verbindingen downloaden als CSV', icon: 'download', href: exportEdgesUrl() },
  { text: 'Beleid downloaden als JSON', icon: 'download', href: exportCorpusUrl() },
  { text: 'Beleid downloaden als ArchiMate (XML)', icon: 'download', href: exportArchimateUrl() },
];

const ALL_NODE_TYPES = Object.values(NodeType);

export function CorpusPage() {
  const { hasPermission } = usePermissions();
  const isPhone = useIsPhone();
  const compact = useIsCompact();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const { subscribe } = useGlobalFileDropContext();
  const [droppedFile, setDroppedFile] = useState<File | undefined>(undefined);

  // Subscribe to global file drops while this page is mounted
  useEffect(() => {
    return subscribe((files) => {
      setDroppedFile(files[0]);
      setShowCreateForm(true);
    });
  }, [subscribe]);
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const viewMode: ViewMode = viewParam === 'graph' ? 'graph' : viewParam === 'matrix' ? 'matrix' : 'list';
  const { nodeLabel, edgeLabel: vocabEdgeLabel } = useVocabulary();

  // Node type filter: derived from URL, omit param when all selected
  const enabledNodeTypes = useMemo<Set<NodeType>>(() => {
    const typesParam = searchParams.get('types');
    if (!typesParam) return new Set(ALL_NODE_TYPES);
    if (typesParam === 'none') return new Set<NodeType>();
    const parsed = typesParam
      .split(',')
      .filter((t) => ALL_NODE_TYPES.includes(t as NodeType)) as NodeType[];
    return parsed.length > 0 ? new Set(parsed) : new Set(ALL_NODE_TYPES);
  }, [searchParams]);

  const { input: searchInput, onInput: setSearchInput, query: searchQuery } = useSearchParamInput('q');

  // Edge type filter state (fetched in graph and matrix modes)
  const { data: graphData, isLoading: isGraphLoading, error: graphError, refetch: refetchGraph } = useGraphView(undefined, undefined, viewMode === 'graph' || viewMode === 'matrix');

  const availableEdgeTypes = useMemo(() => {
    if (!graphData?.edges) return [];
    const types = new Set<string>();
    for (const edge of graphData.edges) {
      if (edge.edge_type_id) types.add(edge.edge_type_id);
    }
    return [...types].sort();
  }, [graphData?.edges]);

  // Edge type filter: derived from URL, default to all available when param absent
  const enabledEdgeTypes = useMemo<Set<string>>(() => {
    const edgesParam = searchParams.get('edges');
    if (!edgesParam) return new Set(availableEdgeTypes);
    if (edgesParam === 'none') return new Set<string>();
    const parsed = edgesParam.split(',').filter((t) => availableEdgeTypes.includes(t));
    return parsed.length > 0 ? new Set(parsed) : new Set(availableEdgeTypes);
  }, [searchParams, availableEdgeTypes]);

  const edgeTypeFilterOptions: MultiSelectOption[] = useMemo(
    () => availableEdgeTypes.map((t) => ({ value: t, label: vocabEdgeLabel(t) })),
    [availableEdgeTypes, vocabEdgeLabel],
  );

  const nodeTypeFilterOptions: MultiSelectOption[] = useMemo(() =>
    ALL_NODE_TYPES.map((t) => ({
      value: t,
      label: nodeLabel(t),
    })),
  [nodeLabel]);

  const handleNodeTypesChange = useCallback((next: Set<string>) => {
    setSearchParams((prev) => {
      const allSelected = ALL_NODE_TYPES.every((t) => next.has(t));
      if (allSelected) prev.delete('types');
      else if (next.size === 0) prev.set('types', 'none');
      else prev.set('types', [...next].join(','));
      return prev;
    }, { replace: true });
  }, [setSearchParams]);

  const handleEdgeTypesChange = useCallback((next: Set<string>) => {
    setSearchParams((prev) => {
      const allSelected = availableEdgeTypes.every((t) => next.has(t));
      if (allSelected) prev.delete('edges');
      else if (next.size === 0) prev.set('edges', 'none');
      else prev.set('edges', [...next].join(','));
      return prev;
    }, { replace: true });
  }, [setSearchParams, availableEdgeTypes]);

  // Matrix-specific: row and column node type selectors from URL
  const matrixRowType = (searchParams.get('rowType') as NodeType) || NodeType.DOEL;
  const matrixColType = (searchParams.get('colType') as NodeType) || NodeType.INSTRUMENT;

  const setMatrixRowType = useCallback((type: NodeType) => {
    setSearchParams((prev) => {
      prev.set('rowType', type);
      return prev;
    }, { replace: true });
  }, [setSearchParams]);

  const setMatrixColType = useCallback((type: NodeType) => {
    setSearchParams((prev) => {
      prev.set('colType', type);
      return prev;
    }, { replace: true });
  }, [setSearchParams]);

  const setViewMode = useCallback((mode: ViewMode) => {
    setSearchParams((prev) => {
      if (mode === 'list') {
        prev.delete('view');
      } else {
        prev.set('view', mode);
      }
      return prev;
    }, { replace: true });
  }, [setSearchParams]);

  // The filters as fields, in place.
  const filterFields = (
    <>
      {viewMode !== 'matrix' && (
        <FilterSlot>
          <MultiSelect
            value={enabledNodeTypes as Set<string>}
            onChange={handleNodeTypesChange}
            options={nodeTypeFilterOptions}
            allLabel="Alle types"
          />
        </FilterSlot>
      )}
      {(viewMode === 'graph' || viewMode === 'matrix') && edgeTypeFilterOptions.length > 0 && (
        <FilterSlot>
          <MultiSelect
            value={enabledEdgeTypes}
            onChange={handleEdgeTypesChange}
            options={edgeTypeFilterOptions}
            allLabel="Alle verbindingen"
          />
        </FilterSlot>
      )}
      {viewMode === 'matrix' && (
        <>
          <FilterSelect
            label="Type in de rijen"
            value={matrixRowType}
            onChange={(v) => setMatrixRowType(v as NodeType)}
            options={ALL_NODE_TYPES.map((t) => ({ value: t, label: `Rij: ${nodeLabel(t)}` }))}
          />
          <FilterSelect
            label="Type in de kolommen"
            value={matrixColType}
            onChange={(v) => setMatrixColType(v as NodeType)}
            options={ALL_NODE_TYPES.map((t) => ({ value: t, label: `Kolom: ${nodeLabel(t)}` }))}
          />
        </>
      )}
    </>
  );

  // The same filters as rows, for the sheet.
  const filterRows = (
    <>
      {viewMode === 'matrix' ? (
        <>
          <ChoiceGroup title="Rijen" value={matrixRowType} onChange={(v) => setMatrixRowType(v as NodeType)} options={nodeTypeFilterOptions} />
          <ChoiceGroup title="Kolommen" value={matrixColType} onChange={(v) => setMatrixColType(v as NodeType)} options={nodeTypeFilterOptions} />
        </>
      ) : (
        <FilterGroup title="Type" value={enabledNodeTypes as Set<string>} onChange={handleNodeTypesChange} options={nodeTypeFilterOptions} allLabel="Alle types" />
      )}
      {viewMode !== 'list' && edgeTypeFilterOptions.length > 0 && (
        <FilterGroup title="Verbinding" value={enabledEdgeTypes} onChange={handleEdgeTypesChange} options={edgeTypeFilterOptions} allLabel="Alle verbindingen" />
      )}
    </>
  );
  const activeFilters = [
    ...(viewMode !== 'matrix'
      ? activeValues(enabledNodeTypes as Set<string>, handleNodeTypesChange, nodeTypeFilterOptions)
      : []),
    ...(viewMode !== 'list' ? activeValues(enabledEdgeTypes, handleEdgeTypesChange, edgeTypeFilterOptions) : []),
  ];

  return (
    <nldd-container gap={isPhone ? '16' : '24'}>
      <PageToolbar
        search={{ value: searchInput, onChange: setSearchInput, label: 'Zoek in beleid' }}
        filters={compact ? filterRows : filterFields}
        active={activeFilters}
        view={<ViewToggle value={viewMode} onChange={setViewMode} options={VIEW_OPTIONS} />}
        actions={EXPORT_ACTIONS}
        add={hasPermission('node:create') && { text: 'Nieuw onderwerp', onClick: () => setShowCreateForm(true) }}
      />

      {/* View content */}
      {viewMode === 'list' ? (
        <NodeList enabledNodeTypes={enabledNodeTypes} searchQuery={searchQuery} />
      ) : viewMode === 'graph' ? (
        <CorpusGraph enabledNodeTypes={enabledNodeTypes} searchQuery={searchQuery} enabledEdgeTypes={enabledEdgeTypes} graphData={graphData} isLoading={isGraphLoading} error={graphError} onRetry={refetchGraph} />
      ) : viewMode === 'matrix' ? (
        <CorpusMatrix
          rowNodeType={matrixRowType}
          colNodeType={matrixColType}
          enabledEdgeTypes={enabledEdgeTypes}
          searchQuery={searchQuery}
          graphData={graphData}
          isLoading={isGraphLoading}
          error={graphError}
          onRetry={refetchGraph}
        />
      ) : null}

      {/* Create form modal */}
      <NodeCreateForm
        open={showCreateForm}
        onClose={() => { setShowCreateForm(false); setDroppedFile(undefined); }}
        initialBijlageFile={droppedFile}
      />
    </nldd-container>
  );
}
