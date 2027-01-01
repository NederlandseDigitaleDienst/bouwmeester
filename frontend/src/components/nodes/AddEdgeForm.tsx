import { useState, useCallback, useMemo } from 'react';
import { Modal } from '@/components/common/Modal';
import { Input } from '@/components/common/Input';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { useCreateEdge } from '@/hooks/useEdges';
import { useNodes, useCreateNode } from '@/hooks/useNodes';
import { useCreatableNodeTypeOptions } from '@/hooks/useNodeTypeOptions';
import { useValidEdgeTypes } from '@/hooks/useEdgeTypes';
import { NodeType } from '@/types';
import type { SelectOption } from '@/components/common/CreatableSelect';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { EDGE_TYPE_VOCABULARY } from '@/vocabulary';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';

interface AddEdgeFormProps {
  open: boolean;
  onClose: () => void;
  sourceNodeId: string;
  sourceNodeType?: string;
}

export function AddEdgeForm({ open, onClose, sourceNodeId, sourceNodeType }: AddEdgeFormProps) {
  const { nodeLabel, edgeLabel: vocabEdgeLabel } = useVocabulary();
  const [targetId, setTargetId] = useState('');
  const [edgeType, setEdgeType] = useState('');
  const [description, setDescription] = useState('');
  const [newNodeType, setNewNodeType] = useState<string>(NodeType.DOSSIER);
  const newNodeTypeOptions = useCreatableNodeTypeOptions();
  const createEdge = useCreateEdge();
  const createNode = useCreateNode();
  const { data: allNodes } = useNodes();

  // Determine target node type for progressive filtering
  const targetNode = useMemo(
    () => allNodes?.find((n) => n.id === targetId),
    [allNodes, targetId],
  );
  const targetNodeType = targetNode?.node_type;

  // Fetch valid edge types based on schema rules
  const { data: validTypes } = useValidEdgeTypes(sourceNodeType, targetNodeType);

  const allEdgeTypeKeys = useMemo(() => Object.keys(EDGE_TYPE_VOCABULARY), []);

  const filteredEdgeTypeKeys = useMemo(() => {
    if (!validTypes?.schema_active) return allEdgeTypeKeys;
    return allEdgeTypeKeys.filter((key) => validTypes.edge_type_ids.includes(key));
  }, [validTypes, allEdgeTypeKeys]);

  const edgeTypeOptions: SelectOption[] = filteredEdgeTypeKeys.map((key) => ({
    value: key,
    label: vocabEdgeLabel(key),
  }));

  const targetOptions: SelectOption[] = (allNodes ?? [])
    .filter((n) => n.id !== sourceNodeId)
    .map((n) => ({
      value: n.id,
      label: n.title,
      description: nodeLabel(n.node_type),
    }));

  const handleCreateNode = useCallback(
    async (text: string): Promise<string | null> => {
      const node = await createNode.mutateAsync({
        title: text,
        node_type: newNodeType as NodeType,
      });
      return node.id;
    },
    [createNode, newNodeType],
  );

  // When target changes, clear edge type so user re-selects from filtered list
  const handleTargetChange = useCallback(
    (newTargetId: string) => {
      setTargetId(newTargetId);
      if (validTypes?.schema_active) {
        setEdgeType('');
      }
    },
    [validTypes],
  );

  const { errors, check } = useFormCheck(
    {
      target: !targetId && 'Er moet een onderwerp gekozen zijn.',
      edgeType: !edgeType && 'Er moet een type gekozen zijn.',
    },
    open,
  );

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!check()) return;

    try {
      await createEdge.mutateAsync({
        from_node_id: sourceNodeId,
        to_node_id: targetId,
        edge_type_id: edgeType,
        description: description.trim() || undefined,
      });
    } catch {
      return; // useCreateEdge said why; the form stays open.
    }

    setTargetId('');
    setEdgeType('');
    setDescription('');
    onClose();
  };

  return (
    <Modal
      form
      dismissText="Annuleer"
      open={open}
      onClose={onClose}
      title="Verbinding toevoegen"
      footer={
        <NlddButton
            onClick={handleSubmit}
            loading={createEdge.isPending}
            text="Voeg toe"
          />
      }
    >
      {/*
        Submit/cancel live in Modal's `footer`, a sibling of `children`, not
        a descendant of nldd-form, so nldd-form-actions cannot reach them
        from here. Wrapping the body still gets autofill and label-alignment
        inheritance for the fields.
      */}
      <nldd-form>
      <form noValidate onSubmit={handleSubmit}>
        <nldd-container gap="16">
          <CreatableSelect
            label="Verbinden met"
            value={targetId}
            onChange={handleTargetChange}
            options={targetOptions}
            placeholder="Kies een onderwerp..."
            onCreate={handleCreateNode}
            createLabel="Typ een nieuwe titel om een onderwerp aan te maken"
            required
            error={errors.target}
          />

          {!targetId && (
            <CreatableSelect
              label="Type bij nieuw onderwerp"
              value={newNodeType}
              onChange={setNewNodeType}
              options={newNodeTypeOptions}
              searchable={false}
              required
            />
          )}

          <CreatableSelect
            label="Type verbinding"
            value={edgeType}
            onChange={setEdgeType}
            options={edgeTypeOptions}
            placeholder="Kies een type..."
            required
            error={errors.edgeType}
          />

          <Input
            label="Beschrijving"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Toelichting op de verbinding..."
          />
        </nldd-container>
      </form>
      </nldd-form>
    </Modal>
  );
}
