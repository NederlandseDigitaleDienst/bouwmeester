import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Stuk } from '@/api/initiatiefBeleid';
import { DetailSection } from '@/components/common/DetailSection';
import { KiesVenster } from '@/components/common/KiesVenster';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { DebatAankondigingenSection } from '@/components/debatten/DebatAankondigingenSection';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { ParlementairVenster } from '@/components/parlementair/ParlementairVenster';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useToast } from '@/contexts/ToastContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useUnderDetails } from '@/hooks/useUnderDetails';
import { useLinkOnderwerp, useOnderwerpen, useStukken, useStukWeg, useUnlinkOnderwerp, useZoektermen } from '@/hooks/useInitiatiefBeleid';
import { useNodes } from '@/hooks/useNodes';
import { useParlementairItem } from '@/hooks/useParlementair';
import { usePermissions } from '@/hooks/usePermissions';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { NodeType, PARLEMENTAIR_TYPE_LABELS, type InitiatiefDetail } from '@/types';
import { formatDateShort } from '@/utils/dates';
import { initiatiefPath } from '@/utils/initiatiefRoutes';
import { opsomming } from '@/utils/tekst';
import { doelTekst, waaromTekst, WERKT_AAN } from './waarom';

const EERST = 5;

/**
 * The tab Beleid: what we work on, what is new from the Kamer about that, and
 * which debates are coming. What it is set to (search terms, channels) is in
 * the settings; here a line says what we look for, for whoever wonders why
 * something is in the list or is missing.
 */
export function InitiatiefBeleid({ initiatief }: { initiatief: InitiatiefDetail }) {
  const canEdit = initiatief.access_level === 'eigenaar' || initiatief.access_level === 'contributor';
  const { hasPermission } = usePermissions();
  return (
    <nldd-container gap="32" sm-gap="24">
      {hasPermission('node:read') && <WaarWeAanWerken id={initiatief.id} canEdit={canEdit} />}
      {hasPermission('parlementair:read') && <NieuwUitDeKamer id={initiatief.id} canEdit={canEdit} />}
      <DebatAankondigingenSection initiatiefId={initiatief.id} canEdit={canEdit} />
    </nldd-container>
  );
}

function WaarWeAanWerken({ id, canEdit }: { id: string; canEdit: boolean }) {
  const { data = [], isLoading, isError, refetch } = useOnderwerpen(id);
  const { openNodeDetail } = useNodeDetail();
  const { nodeLabel } = useVocabulary();
  const { showSuccess } = useToast();
  const link = useLinkOnderwerp(id);
  const unlink = useUnlinkOnderwerp(id);
  const [adding, setAdding] = useState(false);

  const weg = (nodeId: string) =>
    unlink.mutate(nodeId, {
      onSuccess: () =>
        showSuccess('Het onderwerp is hier weg. In Beleid blijft het staan.', {
          label: 'Ongedaan maken',
          onAction: () => link.mutate(nodeId),
        }),
    });

  return (
    <DetailSection
      onPage
      title="Waar we aan werken"
      count={data.length}
      action={canEdit && (
        <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" text="Toevoegen" accessibleLabel="Onderwerp toevoegen" onClick={() => setAdding(true)} />
      )}
    >
      {isLoading ? (
        <LoadingSpinner padding="16" />
      ) : isError ? (
        <LoadError what="De onderwerpen" onRetry={refetch} />
      ) : data.length === 0 ? (
        <nldd-text size="sm" color="secondary">
          <p>{canEdit ? 'Zeg aan welk probleem of welke maatregel uit Beleid jullie werken. Kamerstukken daarover komen dan hier te staan.' : 'Nog geen onderwerpen'}</p>
        </nldd-text>
      ) : (
        <Lijst rijen={data} label="Waar we aan werken" wat="onderwerpen">
          {(o) => (
            <LijstRij
              key={o.id}
              titel={o.titel}
              feiten={[[nodeLabel(o.node_type), WERKT_AAN[o.node_type]].filter(Boolean).join(' '), doelTekst(o)]}
              onOpen={() => openNodeDetail(o.id)}
              acties={canEdit ? [{ text: 'Haal van de lijst', icon: 'trash', destructive: true, onSelect: () => weg(o.id) }] : undefined}
            />
          )}
        </Lijst>
      )}
      {adding && (
        <OnderwerpKiezen
          gekozen={new Set(data.map((o) => o.id))}
          loading={link.isPending}
          onClose={() => setAdding(false)}
          onAdd={(nodeId) => link.mutateAsync(nodeId)}
        />
      )}
    </DetailSection>
  );
}

function OnderwerpKiezen({ gekozen, loading, onClose, onAdd }: {
  gekozen: Set<string>;
  loading: boolean;
  onClose: () => void;
  onAdd: (nodeId: string) => Promise<unknown>;
}) {
  const { nodeLabel } = useVocabulary();
  const soorten = [
    useNodes(NodeType.PROBLEEM, undefined, 500),
    useNodes(NodeType.BELEIDSOPTIE, undefined, 500),
    useNodes(NodeType.MAATREGEL, undefined, 500),
    useNodes(NodeType.INSTRUMENT, undefined, 500),
  ];
  const options = soorten
    .flatMap(({ data = [] }) => data)
    .filter((n) => !gekozen.has(n.id))
    .sort((a, b) => a.title.localeCompare(b.title, 'nl'))
    .map((n) => ({ value: n.id, label: n.title, description: nodeLabel(n.node_type) }));
  return (
    <KiesVenster
      title="Onderwerp toevoegen"
      label="Waar werken jullie aan?"
      placeholder="Zoek in Beleid"
      verplicht="Er moet een onderwerp gekozen zijn."
      uitleg="Een probleem, beleidsoptie, maatregel of instrument. Het doel erachter volgt vanzelf uit de verbindingen in Beleid."
      options={options}
      loading={loading}
      onClose={onClose}
      onAdd={onAdd}
    />
  );
}

function NieuwUitDeKamer({ id, canEdit }: { id: string; canEdit: boolean }) {
  const [terloops, setTerloops] = useState(false);
  const { data, isLoading, isError, refetch } = useStukken(id, terloops);
  const { showSuccess } = useToast();
  const haalWeg = useStukWeg(id);
  const sheet = useUrlSheet();
  const [alles, setAlles] = useState(false);
  const openId = sheet.params.get('stuk');

  // Off the list at once; the server confirms it a moment later.
  const bezig = haalWeg.isPending && haalWeg.variables.weg ? haalWeg.variables.stukId : null;
  const stukken = (data?.stukken ?? []).filter((s) => s.id !== bezig);
  const shown = alles ? stukken : stukken.slice(0, EERST);

  const weg = (stuk: Stuk) =>
    haalWeg.mutate({ stukId: stuk.id, weg: true }, {
      onSuccess: () =>
        showSuccess('Het Kamerstuk is hier weg.', {
          label: 'Ongedaan maken',
          onAction: () => haalWeg.mutate({ stukId: stuk.id, weg: false }),
        }),
    });

  return (
    <DetailSection onPage title="Nieuw uit de Kamer">
      {isLoading ? (
        <LoadingSpinner padding="16" />
      ) : isError ? (
        <LoadError what="De Kamerstukken" onRetry={refetch} />
      ) : (
        <>
          {stukken.length > 0 && (
            <Lijst rijen={shown} label="Nieuw uit de Kamer" wat="Kamerstukken">
              {(stuk) => (
                <LijstRij
                  key={stuk.id}
                  titel={stuk.titel}
                  feiten={[PARLEMENTAIR_TYPE_LABELS[stuk.type] ?? stuk.type, waaromTekst(stuk)[0]]}
                  datum={stuk.datum ? { tekst: formatDateShort(stuk.datum) } : null}
                  onOpen={() => sheet.push('stuk', stuk.id)}
                  icoonKnop={canEdit ? { tekst: 'Hoort hier niet bij', icon: 'dismiss', onClick: () => weg(stuk) } : undefined}
                />
              )}
            </Lijst>
          )}
          {stukken.length === 0 && (
            <nldd-text size="sm"><p>Niets nieuws in de laatste drie maanden.</p></nldd-text>
          )}
          {!alles && stukken.length > EERST && (
            <nldd-container layout="row">
              <NlddButton variant="neutral-transparent" size="sm" text={`Toon alle ${stukken.length}`} accessibleLabel="Alle Kamerstukken tonen" onClick={() => setAlles(true)} />
            </nldd-container>
          )}
          <WaarWeOpLetten id={id} canEdit={canEdit} terloops={data?.terloops ?? 0} onToonTerloops={() => { setTerloops(true); setAlles(true); }} />
        </>
      )}
      {openId && <StukVenster id={openId} onClose={() => sheet.close('stuk')} />}
    </DetailSection>
  );
}

/** What the list is made of, in one sentence, with the way to change it. */
function WaarWeOpLetten({ id, canEdit, terloops, onToonTerloops }: {
  id: string;
  canEdit: boolean;
  terloops: number;
  onToonTerloops: () => void;
}) {
  const { data: termen } = useZoektermen(id);
  const navigate = useNavigate();
  const [alle, setAlle] = useState(false);
  if (!termen) return null;
  const meer = termen.length - EERST;
  const genoemd = alle || meer <= 1 ? opsomming(termen) : `${termen.slice(0, EERST).join(', ')} en ${meer} andere`;
  return (
    <nldd-text size="sm" color="secondary">
      <p>
        {termen.length > 0
          ? `We letten op waar we aan werken, en op de zoektermen ${genoemd}. `
          : 'We letten op waar we aan werken. Er zijn nog geen zoektermen. '}
        {canEdit ? (
          <NlddActionText text="Zoektermen aanpassen" onClick={() => navigate(`${initiatiefPath(id, 'instellingen')}?open=zoektermen`)} />
        ) : (
          !alle && meer > 1 && <NlddActionText text="Toon alle" onClick={() => setAlle(true)} />
        )}
      </p>
      {terloops > 0 && (
        <p>
          {terloops === 1 ? 'Eén ander stuk noemt' : `${terloops} andere stukken noemen`} een zoekterm alleen terloops.{' '}
          <NlddActionText text={terloops === 1 ? 'Toon het ook' : 'Toon die ook'} onClick={onToonTerloops} />
        </p>
      )}
    </nldd-text>
  );
}

function StukVenster({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: item } = useParlementairItem(id);
  const mayOpen = useUnderDetails(!!item);
  return item ? <ParlementairVenster item={item} open={mayOpen} onClose={onClose} onKlaar={onClose} /> : null;
}
