import { useState } from 'react';
import type { EenheidKeuze, VakKoppeling } from '@/api/orgplaten';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { NlddButton } from '@/components/nldd/NlddButton';

export interface VakOptie {
  /** `eenheid:<id>` or `svb:<id>`. */
  value: string;
  label: string;
}

interface VakRijProps {
  nodeId: string;
  label: string;
  /** What is known about the box, under its name. */
  uitleg: string;
  suggesties?: EenheidKeuze[];
  opties: VakOptie[];
  bezig: boolean;
  /** Start as a new eenheid; left out where there is nothing to hang it under. */
  onNieuw?: () => void;
  /** Already only a drawing: then the way back is offered. */
  los?: boolean;
  onKoppel: (k: VakKoppeling) => void;
}

/** One box of the plate, and what it stands for in the organisation. */
export function VakRij({ nodeId, label, uitleg, suggesties = [], opties, bezig, onNieuw, los = false, onKoppel }: VakRijProps) {
  const [kiezen, setKiezen] = useState(false);
  const koppelAan = (id: string) => onKoppel({ node_id: nodeId, soort: 'eenheid', id });
  return (
    <nldd-container gap="8">
      <nldd-container layout="wrap" gap="8" vertical-alignment="center">
        <nldd-container grow width="240px" gap="4">
          <nldd-text size="sm" weight="medium"><p>{label}</p></nldd-text>
          <nldd-text size="xs" color="secondary"><p>{uitleg}</p></nldd-text>
        </nldd-container>
        <nldd-container layout="wrap" width="fit-content" gap="8">
          <NlddButton
            text={kiezen ? 'Sluit' : 'Kiezen'}
            accessibleLabel={`${kiezen ? 'Sluit' : 'Kiezen'}: ${label}`}
            variant="secondary"
            size="sm"
            onClick={() => setKiezen((v) => !v)}
          />
          {onNieuw && (
            <NlddButton text="Aanmaken" accessibleLabel={`Aanmaken: ${label}`} variant="secondary" size="sm" disabled={bezig} onClick={onNieuw} />
          )}
          <NlddButton
            text={los ? 'Hoort er wel in' : 'Alleen tekening'}
            accessibleLabel={`${los ? 'Hoort er wel in' : 'Alleen tekening'}: ${label}`}
            variant="secondary"
            size="sm"
            disabled={bezig}
            onClick={() => onKoppel({ node_id: nodeId, soort: los ? 'geen' : 'los' })}
          />
        </nldd-container>
      </nldd-container>
      {suggesties.length > 0 && (
        <nldd-container layout="wrap" gap="8">
          {suggesties.map((s) => (
            <NlddButton key={s.id} text={`Is ${s.pad}`} variant="secondary" size="sm" disabled={bezig} onClick={() => koppelAan(s.id)} />
          ))}
        </nldd-container>
      )}
      {kiezen && (
        <CreatableSelect
          label={`Waar staat ${label} voor?`}
          value=""
          options={opties}
          placeholder="Zoek een eenheid of samenwerkingsverband"
          hideOptional
          onChange={(v) => {
            const [soort, id] = v.split(':');
            if (!id) return;
            setKiezen(false);
            onKoppel({ node_id: nodeId, soort: soort as 'eenheid' | 'svb', id });
          }}
        />
      )}
    </nldd-container>
  );
}
