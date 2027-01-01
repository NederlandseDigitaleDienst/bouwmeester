import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { errorDetail } from '@/api/client';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  CONTAINER_KINDS,
  GRID,
  PERSON_KINDS,
  addBox,
  addEdge,
  addPerson,
  containerOf,
  contents,
  hitTest,
  livingIn,
  moveNodes,
  nodeName,
  personIdOf,
  removeEdge,
  removeNode,
  setBox,
  setRole,
  setSt,
  snap,
  toDisplay,
  updateNode,
  withLayout,
  type StoredLayout,
  type StoredNode,
  type StoredPlaat,
} from '@/components/orgplaat/editModel';
import { EMP, toPlate } from '@/components/orgplaat/model';
import { OrgPlaatRenderer, PLATE_WIDTH } from '@/components/orgplaat/render';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { usePeople } from '@/hooks/usePeople';
import { usePermissions } from '@/hooks/usePermissions';
import { useKringen } from '@/hooks/useSmoelenboek';
import { useSamenwerkingsverbanden } from '@/hooks/useSamenwerkingsverbanden';
import { getOrgplaatVersie, type OrgPlaatVersie } from '@/api/orgplaten';
import { useOrgplaatBron, useOrgplaatVersies, useOrgplaten, useUpdateOrgplaat } from '@/hooks/useOrgplaten';
import type { OrgPlaatEdgeKind, OrgPlaatNode } from '@/types/orgplaat';
import '@/components/orgplaat/orgplaat.css';
import { useFormCheck } from '@/hooks/useFormCheck';

const KIND_LABELS: Record<OrgPlaatNode['kind'], string> = {
  org: 'Organisatie',
  brand: 'Leverancier',
  group: 'Groep',
  card: 'Kaart',
  chip: 'Persoon',
  mini: 'Teamlid',
  money: 'Geldstroom',
};
const EDGE_OPTIONS: { value: OrgPlaatEdgeKind; label: string }[] = [
  { value: 'sturing', label: 'Sturing' },
  { value: 'geld', label: 'GDI-geld' },
  { value: 'geld2', label: 'Ander geld' },
  { value: 'opdracht', label: 'Opdracht' },
];
const EMP_OPTIONS = Object.entries(EMP)
  .filter(([k]) => k !== 'min')
  .map(([value, label]) => ({ value, label }));
const HANDLE = 12;

function MultiLine({ label, value, rows = 3, onChange }: { label: string; value: string; rows?: number; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-form-field label={label} optional>
      <nldd-multi-line-text-field ref={ref} value={value} rows={rows} width="full" />
    </nldd-form-field>
  );
}

function Vinkje({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'change',
    useCallback((e: Event) => onChange(Boolean((e as CustomEvent<{ checked?: boolean }>).detail?.checked)), [onChange]),
  );
  return <nldd-checkbox-field ref={ref} label={label} checked={orUndef(checked)} />;
}

type Drag =
  | { mode: 'move'; ids: string[]; x: number; y: number; base: StoredPlaat; moved: boolean }
  | { mode: 'resize'; id: string; x: number; y: number; w: number; h: number; base: StoredPlaat; moved: boolean };

export default function OrgPlaatEditPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { data: bron, isLoading, error } = useOrgplaatBron(slug);
  const { data: lijst } = useOrgplaten();
  const { data: people = [] } = usePeople();
  const { isSuperAdmin } = usePermissions();
  const opslaan = useUpdateOrgplaat(slug);

  const [saved, setSaved] = useState<StoredPlaat | null>(null);
  const [draft, setDraftState] = useState<StoredPlaat | null>(null);
  // the latest draft, also between renders: two quick changes build on each other
  const draftRef = useRef<StoredPlaat | null>(null);
  const setDraft = useCallback((d: StoredPlaat | null) => {
    draftRef.current = d;
    setDraftState(d);
  }, []);
  const [past, setPast] = useState<StoredPlaat[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [notitie, setNotitie] = useState('');
  const [wijziging, setWijziging] = useState('');
  const [bekeken, setBekeken] = useState<OrgPlaatVersie | null>(null);
  const [fout, setFout] = useState('');
  const [klaar, setKlaar] = useState('');
  const [weggaan, setWeggaan] = useState(false);
  const [lijnNaar, setLijnNaar] = useState('');
  const [lijnSoort, setLijnSoort] = useState<OrgPlaatEdgeKind>('sturing');

  useEffect(() => {
    // Without changes of your own, follow the server: the first answer can be an
    // older copy from the cache.
    const schoon = draftRef.current === saved;
    if (bron && bron !== saved && (!saved || saved.id !== bron.id || (schoon && bron.layout_sha256 !== saved.layout_sha256))) {
      setSaved(bron);
      setDraft(bron);
      setPast([]);
    }
  }, [bron, saved, setDraft]);

  const dirty = !!draft && draft !== saved;
  const terug = () => navigate(`/orgplaat/${encodeURIComponent(slug)}`);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  /** A change that undo can take back. */
  const change = useCallback(
    (f: (d: StoredPlaat) => StoredPlaat) => {
      const d = draftRef.current;
      if (!d) return;
      const next = f(d);
      if (next === d) return;
      setPast((p) => [...p.slice(-80), d]);
      setDraft(next);
      setKlaar('');
    },
    [setDraft],
  );
  const changeLayout = useCallback(
    (f: (l: StoredLayout) => StoredLayout) => change((d) => withLayout(d, f(d.layout))),
    [change],
  );
  const undo = useCallback(() => {
    if (!past.length) return;
    setBekeken(null);
    setDraft(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }, [past, setDraft]);

  const resolved = lijst?.platen.find((p) => p.slug === slug);
  const peopleMap = useMemo(() => new Map(people.map((p) => [p.id, p.naam])), [people]);
  const display = useMemo(() => (draft ? toDisplay(draft, resolved, peopleMap) : null), [draft, resolved, peopleMap]);
  const displayById = useMemo(() => new Map((display?.nodes ?? []).map((n) => [n.id, n])), [display]);

  // the drawing: the same renderer as the plate page, on one plate, without animation
  const svgRef = useRef<SVGSVGElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const rendererRef = useRef<OrgPlaatRenderer | null>(null);
  useEffect(() => {
    if (!svgRef.current || !display) return;
    rendererRef.current ??= new OrgPlaatRenderer(svgRef.current);
    rendererRef.current.setPlates([toPlate(display)]);
    rendererRef.current.go(0, false);
  }, [display]);
  useEffect(() => () => rendererRef.current?.destroy(), []);

  const toSvg = (e: PointerEvent) => {
    const svg = overlayRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };

  const drag = useRef<Drag | null>(null);
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!draft || e.button !== 0) return;
    const p = toSvg(e);
    overlayRef.current?.focus();
    const sel = selected ? draft.layout.nodes.find((n) => n.id === selected) : undefined;
    if (sel && (e.target as Element).getAttribute('data-handle') !== null) {
      drag.current = { mode: 'resize', id: sel.id, x: p.x, y: p.y, w: sel.st[2], h: sel.st[3], base: draft, moved: false };
    } else {
      const id = hitTest(draft.layout.nodes, p.x, p.y);
      setSelected(id);
      if (!id) return;
      drag.current = { mode: 'move', ids: [id, ...contents(draft.layout.nodes, id)], x: p.x, y: p.y, base: draft, moved: false };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = toSvg(e);
    const dx = p.x - d.x;
    const dy = p.y - d.y;
    if (!d.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
    d.moved = true;
    const layout =
      d.mode === 'move'
        ? moveNodes(d.base.layout, d.ids, snap(dx), snap(dy))
        : setBox(d.base.layout, d.id, { w: snap(d.w + dx), h: snap(d.h + dy) });
    setDraft(withLayout(d.base, layout));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      setPast((p) => [...p.slice(-80), d.base]);
      setKlaar('');
    }
  };

  const remove = useCallback(() => {
    const d = draftRef.current;
    // What the organisation puts here would be back the next time.
    if (!selected || !d || d.vakken?.[selected]?.mensen || livingIn(d, selected)) return;
    changeLayout((l) => removeNode(l, selected));
    setSelected(null);
  }, [selected, changeLayout]);

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (!selected || !draft) return;
    const step = e.shiftKey ? GRID * 5 : GRID;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      changeLayout((l) => moveNodes(l, [selected, ...contents(l.nodes, selected)], dx, dy));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
    } else if (e.key === 'Escape') {
      setSelected(null);
    }
  };

  const voegToe = (containerId: string, person?: { id: string; naam: string }) => {
    const d = draftRef.current;
    if (!d) return;
    const { layout, id } = addPerson(d.layout, containerId, person);
    if (!id) return;
    change(() => withLayout(d, layout));
    setSelected(id);
  };
  const nieuwVak = (kind: 'group' | 'card', container: string | null) => {
    const d = draftRef.current;
    if (!d) return;
    const { layout, id } = addBox(d.layout, kind, container);
    change(() => withLayout(d, layout));
    setSelected(id);
  };

  const bekijk = async (v: OrgPlaatVersie) => {
    setFout('');
    try {
      const d = await getOrgplaatVersie(slug, v.id);
      change((cur) => ({
        ...cur,
        nav: d.nav,
        titel: d.titel,
        bijschrift: d.bijschrift,
        bijschrift_abd: d.bijschrift_abd,
        viewbox_hoogte: d.viewbox_hoogte,
        layout: d.layout,
      }));
      setSelected(null);
      setBekeken(v);
      const tekst = `Teruggezet naar ${datumTijd(v.gemaakt_op)}`;
      if (draftRef.current?.bevroren_at) setNotitie(tekst);
      else setWijziging(tekst);
    } catch (e) {
      setFout(errorDetail(e) || 'Deze versie kon niet geladen worden.');
    }
  };

  const { errors, check } = useFormCheck({
    notitie: !!draft?.bevroren_at && !notitie.trim() && 'Er moet staan wat er gecorrigeerd is.',
  });

  const bewaar = async () => {
    if (!draft || !check()) return;
    setFout('');
    setKlaar('');
    try {
      const res = await opslaan.mutateAsync({
        nav: draft.nav,
        titel: draft.titel,
        bijschrift: draft.bijschrift,
        bijschrift_abd: draft.bijschrift_abd || null,
        viewbox_hoogte: draft.viewbox_hoogte,
        layout: draft.layout,
        basis_sha256: saved?.layout_sha256,
        ...(draft.kring_id !== saved?.kring_id && { kring_id: draft.kring_id }),
        ...(draft.bevroren_at ? { correctie_notitie: notitie } : { notitie: wijziging }),
      });
      setSaved(res);
      setDraft(res);
      setPast([]);
      setNotitie('');
      setWijziging('');
      setBekeken(null);
      setKlaar('Opgeslagen.');
    } catch (e) {
      setFout(errorDetail(e) || 'Opslaan is niet gelukt.');
    }
  };

  if (isLoading || (!draft && !error)) return <LoadingSpinner padding="32" />;
  if (error || !draft || !display)
    return <EmptyState icon="tree-structure" title="Deze plaat bestaat niet, of je mag hem niet bewerken." />;

  const bevroren = !!draft.bevroren_at;
  const magOpslaan = !bevroren || isSuperAdmin;
  const node = selected ? draft.layout.nodes.find((n) => n.id === selected) : undefined;
  const containerId = node ? (CONTAINER_KINDS.has(node.kind) ? node.id : containerOf(draft.layout.nodes, node.id)) : null;
  const zonderPlek = display.zonder_plek;
  const height = draft.viewbox_hoogte;
  const vakken = draft.layout.nodes
    .map((n) => ({ value: n.id, label: `${nodeName(n, displayById.get(n.id))} (${KIND_LABELS[n.kind].toLowerCase()})` }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div data-orgplaat="">
      <nldd-container gap="16">
        <nldd-container layout="wrap" gap="8" vertical-alignment="center">
          <nldd-container grow width="fit-content" min-width="0" gap="4">
            <nldd-title size="display-4">
              <h2>{draft.titel}</h2>
            </nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>Klik een vak om het te kiezen, sleep om te verplaatsen. Pijltjes verschuiven, Delete haalt weg, Cmd+Z maakt ongedaan.</p>
            </nldd-text>
          </nldd-container>
          <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
            <NlddButton text="Terug" variant="secondary" size="sm" onClick={() => (dirty ? setWeggaan(true) : terug())} />
            <ConfirmDialog
              open={weggaan}
              onClose={() => setWeggaan(false)}
              onConfirm={terug}
              title="Wijzigingen niet opgeslagen"
              confirmLabel="Weggaan zonder opslaan"
              cancelLabel="Blijven"
            >
              Je wijzigingen op deze plaat gaan verloren.
            </ConfirmDialog>
            <NlddButton text="Ongedaan maken" variant="secondary" size="sm" disabled={!past.length} onClick={undo} />
            <NlddButton
              text="Bewaar"
              variant="primary"
              size="sm"
              disabled={!dirty || !magOpslaan || opslaan.isPending}
              loading={opslaan.isPending}
              onClick={bewaar}
            />
          </nldd-container>
        </nldd-container>

        {bevroren &&
          (isSuperAdmin ? (
            <nldd-inline-dialog
              text="Deze plaat is bevroren"
              supporting-text="Wijzig hem alleen als hij op zijn datum niet klopte. Een latere verandering hoort in een nieuwe plaat."
            />
          ) : (
            <nldd-inline-dialog
              variant="alert"
              text="Deze plaat is bevroren"
              supporting-text="Een correctie doet een systeembeheerder. Begin voor een latere verandering een nieuwe gedateerde plaat, in het menu van de orgplaat."
            />
          ))}
        {bevroren && isSuperAdmin && (
          <Input label="Wat is er gecorrigeerd?" value={notitie} onChange={(e) => setNotitie(e.target.value)} required error={errors.notitie} />
        )}
        {!bevroren && dirty && (
          <Input
            label="Wat is er veranderd?"
            helperText="Komt in de geschiedenis van de plaat."
            value={wijziging}
            onChange={(e) => setWijziging(e.target.value)}
          />
        )}
        {bekeken && (
          <nldd-inline-dialog
            text={`Je ziet de versie van ${datumTijd(bekeken.gemaakt_op)}`}
            supporting-text="Bewaar zet de plaat terug naar deze versie. Ongedaan maken brengt je terug naar waar je was."
          />
        )}
        {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
        {klaar && <nldd-banner variant="success" size="sm" text={klaar} />}

        <div data-orgplaat-editor="">
          <nldd-box background="base">
            <div data-orgplaat-stage="" data-orgplaat-edit-stage="">
              <svg ref={svgRef} role="img" aria-label={draft.titel} />
              <svg
                ref={overlayRef}
                data-orgplaat-overlay=""
                viewBox={`0 0 ${PLATE_WIDTH} ${height}`}
                tabIndex={0}
                aria-label="Plaat bewerken: klik een vak, sleep om te verplaatsen"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
              >
                <rect x={0} y={0} width={PLATE_WIDTH} height={height} fill="transparent" />
                {node && (
                  <>
                    {contents(draft.layout.nodes, node.id).map((id) => {
                      const n = draft.layout.nodes.find((x) => x.id === id)!;
                      return <rect key={id} data-orgplaat-inside="" x={n.st[0]} y={n.st[1]} width={n.st[2]} height={n.st[3]} />;
                    })}
                    <rect data-orgplaat-selected="" x={node.st[0]} y={node.st[1]} width={node.st[2]} height={node.st[3]} />
                    <rect
                      data-handle=""
                      data-orgplaat-handle=""
                      x={node.st[0] + node.st[2] - HANDLE / 2}
                      y={node.st[1] + node.st[3] - HANDLE / 2}
                      width={HANDLE}
                      height={HANDLE}
                    />
                  </>
                )}
              </svg>
            </div>
          </nldd-box>

          <div data-orgplaat-panel="">
            <nldd-card>
              <nldd-container gap="12" padding="16">
                <Select
                  label="Vak"
                  value={selected ?? ''}
                  onChange={(e) => setSelected(e.target.value || null)}
                  options={[{ value: '', label: 'Hele plaat' }, ...vakken]}
                />
                {node ? (
                  <NodePanel
                    key={node.id}
                    node={node}
                    shown={displayById.get(node.id)}
                    layout={draft.layout}
                    vak={draft.vakken?.[node.id]}
                    gevuld={!!containerId && !!draft.vakken?.[containerId]?.mensen}
                    leeft={!!livingIn(draft, node.id)}
                    people={people}
                    peopleMap={peopleMap}
                    containerId={containerId}
                    zonderPlek={zonderPlek}
                    lijnNaar={lijnNaar}
                    lijnSoort={lijnSoort}
                    setLijnNaar={setLijnNaar}
                    setLijnSoort={setLijnSoort}
                    changeLayout={changeLayout}
                    voegToe={voegToe}
                    nieuwVak={nieuwVak}
                    remove={remove}
                    select={setSelected}
                  />
                ) : (
                  <>
                    <PlatePanel draft={draft} change={change} zonderPlek={zonderPlek} nieuwVak={nieuwVak} />
                    <Geschiedenis slug={slug} bekeken={bekeken?.id ?? null} onBekijk={bekijk} />
                  </>
                )}
              </nldd-container>
            </nldd-card>
          </div>
        </div>
      </nldd-container>
    </div>
  );
}

const datumTijd = (iso: string) =>
  new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Saved states of the plate, newest first; one can be loaded into the editor. */
function Geschiedenis({
  slug,
  bekeken,
  onBekijk,
}: {
  slug: string;
  bekeken: string | null;
  onBekijk: (v: OrgPlaatVersie) => void;
}) {
  const { data: versies = [], isLoading } = useOrgplaatVersies(slug);
  const [alles, setAlles] = useState(false);
  if (isLoading) return null;
  const zichtbaar = alles ? versies : versies.slice(0, 8);
  return (
    <>
      <nldd-divider />
      <nldd-title size="display-6">
        <h4>Geschiedenis</h4>
      </nldd-title>
      {versies.length === 0 && (
        <nldd-text size="sm" color="secondary">
          <p>Nog geen eerdere versies.</p>
        </nldd-text>
      )}
      {zichtbaar.map((v, i) => (
        <nldd-container key={v.id} layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0" gap="4">
            <nldd-text size="sm"><p>{v.notitie || (i === 0 ? 'Huidige versie' : 'Zonder toelichting')}</p></nldd-text>
            <nldd-text size="xs" color="secondary">
              <p>{[datumTijd(v.gemaakt_op), v.door, v.bron === 'nldd-org' ? 'uit nldd-org' : null].filter(Boolean).join(' · ')}</p>
            </nldd-text>
          </nldd-container>
          {i > 0 && (
            <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
              <NlddButton
                text={bekeken === v.id ? 'Bekeken' : 'Bekijken'}
                variant="secondary"
                size="sm"
                disabled={bekeken === v.id}
                onClick={() => onBekijk(v)}
              />
            </nldd-container>
          )}
        </nldd-container>
      ))}
      {versies.length > 8 && (
        <nldd-container layout="row">
          <NlddButton
            text={alles ? 'Minder tonen' : `Alle ${versies.length} versies`}
            variant="secondary"
            size="sm"
            onClick={() => setAlles(!alles)}
          />
        </nldd-container>
      )}
    </>
  );
}

type NieuwVak = (kind: 'group' | 'card', container: string | null) => void;

function VakKnoppen({ nieuwVak, container }: { nieuwVak: NieuwVak; container: string | null }) {
  return (
    <>
      <NlddButton text="Nieuwe groep" variant="secondary" size="sm" startIcon="plus" onClick={() => nieuwVak('group', container)} />
      <NlddButton text="Nieuwe kaart" variant="secondary" size="sm" startIcon="plus" onClick={() => nieuwVak('card', container)} />
    </>
  );
}

/** The circle whose teams and people the newest plate follows. */
function VolgtKring({ draft, change }: { draft: StoredPlaat; change: (f: (d: StoredPlaat) => StoredPlaat) => void }) {
  const { isSuperAdmin } = usePermissions();
  const { data: kringen = [] } = useKringen(isSuperAdmin);
  return (
    <nldd-container gap="4">
      {isSuperAdmin && (
        <Select
          label="Volgt de organisatie van"
          value={draft.kring_id ?? ''}
          onChange={(e) => change((d) => ({ ...d, kring_id: e.target.value || null }))}
          options={[{ value: '', label: 'Niemand, alleen wat getekend is' }, ...kringen.map((k) => ({ value: k.id, label: k.naam }))]}
        />
      )}
      <nldd-text size="xs" color="secondary">
        <p>
          {draft.kring_id
            ? 'Teams en mensen hiervan komen uit de organisatie.'
            : 'Er komen geen teams en mensen uit de organisatie op de plaat.'}
        </p>
      </nldd-text>
    </nldd-container>
  );
}

function PlatePanel({
  draft,
  change,
  zonderPlek,
  nieuwVak,
}: {
  draft: StoredPlaat;
  change: (f: (d: StoredPlaat) => StoredPlaat) => void;
  zonderPlek: { person_id: string; naam: string }[];
  nieuwVak: NieuwVak;
}) {
  return (
    <>
      <nldd-title size="display-5">
        <h3>Plaat</h3>
      </nldd-title>
      <Input label="Titel" value={draft.titel} onChange={(e) => change((d) => ({ ...d, titel: e.target.value }))} />
      <Input label="Naam in de navigatie" value={draft.nav} onChange={(e) => change((d) => ({ ...d, nav: e.target.value }))} />
      <MultiLine
        label="Bijschrift"
        rows={8}
        value={draft.bijschrift}
        onChange={(v) => change((d) => ({ ...d, bijschrift: v }))}
      />
      <nldd-text size="xs" color="secondary">
        <p>Een witregel begint een nieuwe alinea, een regel met ## een tussenkop.</p>
      </nldd-text>
      <MultiLine
        label="Bijschrift zonder namen"
        rows={4}
        value={draft.bijschrift_abd ?? ''}
        onChange={(v) => change((d) => ({ ...d, bijschrift_abd: v }))}
      />
      {draft.soort === 'gedateerd' && !draft.bevroren_at && <VolgtKring draft={draft} change={change} />}
      <Input
        label="Hoogte van de plaat"
        type="number"
        value={String(draft.viewbox_hoogte)}
        onChange={(e) => {
          const h = Number(e.target.value);
          if (h >= 100) change((d) => ({ ...d, viewbox_hoogte: h }));
        }}
      />
      {zonderPlek.length > 0 && (
        <nldd-text size="sm" color="secondary">
          <p>Zonder plek: {zonderPlek.map((z) => z.naam).join(', ')}. Kies een groep om ze toe te voegen.</p>
        </nldd-text>
      )}
      <nldd-divider />
      <nldd-title size="display-6">
        <h4>Vak toevoegen</h4>
      </nldd-title>
      <nldd-text size="sm" color="secondary">
        <p>Het komt onderaan de plaat. Kies eerst een vak om het daarin te zetten.</p>
      </nldd-text>
      <nldd-container layout="wrap" gap="8">
        <VakKnoppen nieuwVak={nieuwVak} container={null} />
      </nldd-container>
    </>
  );
}

/** What follows by itself, with the way to where it is changed. */
function UitOrganisatie({ tekst, href }: { tekst: string; href: string }) {
  const navigate = useNavigate();
  return (
    <nldd-container gap="4">
      <nldd-text size="sm" color="secondary">
        <p>{tekst}</p>
      </nldd-text>
      <nldd-container layout="row">
        <NlddButton text="Wijzigen in de organisatie" variant="secondary" size="sm" onClick={() => navigate(href)} />
      </nldd-container>
    </nldd-container>
  );
}

/** What a box stands for. Nothing chosen: an idea or a product, only drawn. */
function StaatVoor({ value, onKies }: { value: string; onKies: (ref: string | null) => void }) {
  const { data: eenheden = [] } = useOrganisatieFlat();
  const { data: svbs = [] } = useSamenwerkingsverbanden();
  const opties = useMemo(() => {
    const namen = new Map(eenheden.map((e) => [e.id, e.naam]));
    return [
      ...eenheden.map((e) => {
        const boven = e.parent_id ? namen.get(e.parent_id) : undefined;
        return { value: `eenheid:${e.id}`, label: boven ? `${e.naam} (${boven})` : e.naam };
      }),
      ...svbs.map((s) => ({ value: `svb:${s.id}`, label: `${s.naam} (samenwerkingsverband)` })),
    ];
  }, [eenheden, svbs]);
  return (
    <CreatableSelect
      label="Staat voor"
      value={value}
      options={opties}
      placeholder="Alleen getekend, niet in de organisatie"
      onChange={(v) => v && onKies(v)}
      onClear={() => onKies(null)}
    />
  );
}

function NodePanel({
  node,
  shown,
  layout,
  vak,
  gevuld,
  leeft,
  people,
  peopleMap,
  containerId,
  zonderPlek,
  lijnNaar,
  lijnSoort,
  setLijnNaar,
  setLijnSoort,
  changeLayout,
  voegToe,
  nieuwVak,
  remove,
  select,
}: {
  node: StoredNode;
  shown: OrgPlaatNode | undefined;
  layout: StoredLayout;
  /** The eenheid or samenwerkingsverband this box stands for. */
  vak: { soort: 'eenheid' | 'svb'; id: string; mensen: boolean } | undefined;
  /** The box around it (or this box) gets its people from the organisation. */
  gevuld: boolean;
  /** This person stands here because the organisation says so. */
  leeft: boolean;
  people: { id: string; naam: string }[];
  peopleMap: Map<string, string>;
  containerId: string | null;
  zonderPlek: { person_id: string; naam: string }[];
  lijnNaar: string;
  lijnSoort: OrgPlaatEdgeKind;
  setLijnNaar: (v: string) => void;
  setLijnSoort: (v: OrgPlaatEdgeKind) => void;
  changeLayout: (f: (l: StoredLayout) => StoredLayout) => void;
  voegToe: (containerId: string, person?: { id: string; naam: string }) => void;
  nieuwVak: NieuwVak;
  remove: () => void;
  select: (id: string | null) => void;
}) {
  const id = node.id;
  const edit = (f: (n: StoredNode) => StoredNode) => changeLayout((l) => updateNode(l, id, f));
  const pid = personIdOf(node);
  const st5 = typeof node.st[5] === 'string' ? node.st[5] : '';
  const st6 = typeof node.st[6] === 'string' ? node.st[6] : '';
  const personOptions = useMemo(() => people.map((p) => ({ value: p.id, label: p.naam })), [people]);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const lijnen = layout.edges.filter((e) => e.from === id || e.to === id);
  const doelen = layout.nodes
    .filter((n) => n.id !== id && n.kind !== 'money')
    .map((n) => ({ value: n.id, label: nodeName(n) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const container = containerId ? byId.get(containerId) : undefined;
  const opPlaat = new Set(layout.nodes.map(personIdOf).filter(Boolean));
  const nogZonder = zonderPlek.filter((z) => !opPlaat.has(z.person_id));

  return (
    <>
      <nldd-container gap="4">
        <nldd-text size="xs" weight="medium" color="secondary">
          <p>{KIND_LABELS[node.kind]}</p>
        </nldd-text>
        <nldd-title size="display-5">
          <h3>{nodeName(node, shown)}</h3>
        </nldd-title>
      </nldd-container>

      {PERSON_KINDS.has(node.kind) && (
        <>
          <CreatableSelect
            label="Persoon in Bouwmeester"
            value={pid ?? ''}
            options={personOptions}
            placeholder="Zoek een persoon"
            displayValue={pid ? peopleMap.get(pid) : undefined}
            onChange={(v) => v && edit((n) => ({ ...n, ref: `person:${v}` }))}
            onClear={() => edit((n) => ({ ...n, ref: null }))}
          />
          {!pid && (
            <Input label="Naam op de plaat" value={node.label ?? ''} onChange={(e) => edit((n) => ({ ...n, label: e.target.value }))} />
          )}
          {leeft && (
            <UitOrganisatie
              tekst="Het team komt uit de organisatie. Een functie bij de plaatsing gaat voor op de rol hieronder."
              href={`/people?person=${pid}`}
            />
          )}
          <MultiLine label="Rol (met een rol staat de naam groter)" rows={2} value={st6} onChange={(v) => edit((n) => setRole(n, v))} />
          <Select
            label="Werkgever"
            value={node.emp === 'extern' ? 'ext' : (node.emp ?? 'ext')}
            onChange={(e) => edit((n) => ({ ...n, emp: e.target.value }))}
            options={EMP_OPTIONS}
          />
          <Vinkje label="ABD: naam blijft staan met Namen = ABD" checked={!!node.abd} onChange={(v) => edit((n) => ({ ...n, abd: v }))} />
        </>
      )}

      {CONTAINER_KINDS.has(node.kind) && (
        <StaatVoor
          value={node.ref ?? (vak && !node.los ? `${vak.soort}:${vak.id}` : '')}
          onKies={(ref) => edit((n) => ({ ...n, ref, los: ref ? undefined : true }))}
        />
      )}
      {vak && (
        <UitOrganisatie
          tekst={vak.mensen ? 'De naam en de mensen komen uit de organisatie.' : 'De naam komt uit de organisatie.'}
          href={vak.soort === 'eenheid' ? `/organisatie?eenheid=${vak.id}` : `/samenwerkingsverbanden/${vak.id}`}
        />
      )}
      {node.kind === 'group' && (
        <>
          {!vak && <Input label="Naam van de groep" value={st5} onChange={(e) => edit((n) => setSt(n, 5, e.target.value))} />}
          <Vinkje label="Stippellijn" checked={!!node.dash} onChange={(v) => edit((n) => ({ ...n, dash: v }))} />
        </>
      )}
      {node.kind === 'card' && (
        <>
          {!vak && (
            <MultiLine
              label="Titel (een regel per regel)"
              rows={2}
              value={(node.lines ?? []).join('\n')}
              onChange={(v) => edit((n) => ({ ...n, lines: v.split('\n').slice(0, 6) }))}
            />
          )}
          <MultiLine label="Ondertekst" rows={2} value={st5} onChange={(v) => edit((n) => setSt(n, 5, v))} />
          <Vinkje label="Stippellijn" checked={!!node.dashed} onChange={(v) => edit((n) => ({ ...n, dashed: v }))} />
        </>
      )}
      {(node.kind === 'org' || node.kind === 'brand') && (
        <>
          {!vak && <Input label="Naam" value={node.label ?? ''} onChange={(e) => edit((n) => ({ ...n, label: e.target.value }))} />}
          <MultiLine label="Ondertekst" rows={3} value={st5} onChange={(v) => edit((n) => setSt(n, 5, v))} />
        </>
      )}
      {node.kind === 'money' && (
        <Input label="Tekst" value={node.label ?? ''} onChange={(e) => edit((n) => ({ ...n, label: e.target.value }))} />
      )}

      <nldd-container layout="grid" column-count={2} gap="8">
        {(['x', 'y', 'w', 'h'] as const).map((k, i) => (
          <Input
            key={k}
            label={{ x: 'Links', y: 'Boven', w: 'Breedte', h: 'Hoogte' }[k]}
            type="number"
            value={String(node.st[i])}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) changeLayout((l) => setBox(l, id, { [k]: v }));
            }}
          />
        ))}
      </nldd-container>

      {container && !(gevuld && container.kind === 'card') && (
        <>
          <nldd-divider />
          <nldd-title size="display-6">
            <h4>Toevoegen aan {nodeName(container)}</h4>
          </nldd-title>
          <nldd-container layout="wrap" gap="8">
            {!gevuld && (
              <NlddButton text="Nieuwe persoon" variant="secondary" size="sm" startIcon="plus" onClick={() => voegToe(container.id)} />
            )}
            {container.kind !== 'card' && <VakKnoppen nieuwVak={nieuwVak} container={container.id} />}
            {nogZonder.map((z) => (
              <NlddButton
                key={z.person_id}
                text={z.naam}
                variant="secondary"
                size="sm"
                startIcon="plus"
                onClick={() => voegToe(container.id, { id: z.person_id, naam: z.naam })}
              />
            ))}
          </nldd-container>
          {nogZonder.length > 0 && (
            <nldd-text size="xs" color="secondary">
              <p>De namen hierboven horen bij de organisatie van deze plaat, maar hebben nog geen plek op deze plaat.</p>
            </nldd-text>
          )}
        </>
      )}

      <nldd-divider />
      <nldd-title size="display-6">
        <h4>Lijnen</h4>
      </nldd-title>
      {lijnen.length === 0 && (
        <nldd-text size="sm" color="secondary">
          <p>Geen lijnen.</p>
        </nldd-text>
      )}
      {lijnen.map((e) => {
        const ander = byId.get(e.from === id ? e.to : e.from);
        return (
          <nldd-container key={`${e.from}|${e.to}|${e.kind}`} layout="row" gap="8" vertical-alignment="center">
            <nldd-container grow width="0">
              <nldd-text size="sm">
                <p>{e.from === id ? 'naar' : 'van'} {ander ? nodeName(ander) : '?'} ({EDGE_OPTIONS.find((o) => o.value === e.kind)?.label})</p>
              </nldd-text>
            </nldd-container>
            <NlddButton text="Weghalen" variant="secondary" size="sm" onClick={() => changeLayout((l) => removeEdge(l, e))} />
          </nldd-container>
        );
      })}
      <Select
        label="Nieuwe lijn naar"
        value={lijnNaar}
        onChange={(e) => setLijnNaar(e.target.value)}
        options={[{ value: '', label: 'Kies een vak' }, ...doelen]}
      />
      <Select label="Soort lijn" value={lijnSoort} onChange={(e) => setLijnSoort(e.target.value as OrgPlaatEdgeKind)} options={EDGE_OPTIONS} />
      <nldd-container layout="row" gap="8">
        <NlddButton
          text="Lijn toevoegen"
          variant="secondary"
          size="sm"
          disabled={!lijnNaar}
          onClick={() => {
            changeLayout((l) => addEdge(l, id, lijnNaar, lijnSoort));
            setLijnNaar('');
          }}
        />
      </nldd-container>

      <nldd-divider />
      <nldd-container layout="row" gap="8">
        {!leeft && !vak?.mensen && (
          <NlddButton text="Weghalen van de plaat" variant="secondary" size="sm" startIcon="trash" onClick={remove} />
        )}
        <NlddButton text="Klaar" variant="secondary" size="sm" onClick={() => select(null)} />
      </nldd-container>
    </>
  );
}
