import { useCallback, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useOrgplaten } from '@/hooks/useOrgplaten';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { ListTopBar } from '@/components/mobile/ListTopBar';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { Select } from '@/components/common/Select';
import { ViewToggle } from '@/components/common/ViewToggle';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { OrgPlaatList, EmpDot } from '@/components/orgplaat/OrgPlaatList';
import { OrgPlaatRenderer } from '@/components/orgplaat/render';
import { downloadPlate, saveFile, type PlateFormat } from '@/components/orgplaat/downloads';
import {
  EMP,
  EMP_FILTER,
  NAMEN,
  SORT_KEYS,
  WEERGAVEN,
  boxLabel,
  indexForSlug,
  listCsv,
  listRows,
  newestIndex,
  placeOptions,
  searchHits,
  toPlate,
  type Namen,
  type SortKey,
  type Weergave,
} from '@/components/orgplaat/model';
import type { OrgPlaat } from '@/types/orgplaat';
import '@/components/orgplaat/orgplaat.css';

const BASE_PATH = '/orgplaat';

const NAMEN_OPTIONS = [
  { value: 'alle' as const, label: 'Alle', icon: null },
  { value: 'abd' as const, label: 'ABD', icon: null },
  { value: 'aantallen' as const, label: 'Aantallen', icon: null },
];
const WEERGAVE_OPTIONS = [
  { value: 'plaat' as const, label: 'Plaat', icon: null },
  { value: 'lijst' as const, label: 'Lijst', icon: null },
];
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'plek', label: 'Plek' },
  { value: 'naam', label: 'Naam' },
  { value: 'rol', label: 'Rol' },
  { value: 'werkgever', label: 'Werkgever' },
];
const WERKGEVER_OPTIONS = [
  { value: '', label: 'Alle werkgevers' },
  ...EMP_FILTER.map((e) => ({ value: e, label: EMP[e] })),
];
const EDGE_LEGEND = [
  { kind: 'opdracht', text: 'opdracht aan leverancier' },
  { kind: 'geld', text: 'GDI-geld (en formele opdracht)' },
  { kind: 'geld2', text: 'ander geld (en formele opdracht)' },
  { kind: 'sturing', text: 'sturing' },
];
const DOT_LEGEND = ['bzk', 'ezk', 'odi', 'logius', 'kvk', 'ext'];

/** Class of a legend line; the styles are in orgplaat.css. */
const edgeClass = (kind: string) => `edge k-${kind}`;

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** A caption is paragraphs separated by a blank line; one starting with "## " opens with a subheading. */
function Caption({ text }: { text: string }) {
  const out: ReactNode[] = [];
  text.split('\n\n').forEach((block, i) => {
    let rest = block;
    if (rest.startsWith('## ')) {
      const [head, ...lines] = rest.split('\n');
      out.push(<h3 key={`h${i}`}>{head.slice(3)}</h3>);
      rest = lines.join(' ');
    }
    if (rest.trim()) out.push(<p key={`p${i}`}>{rest}</p>);
  });
  return <nldd-rich-text>{out}</nldd-rich-text>;
}

function StepItem({ text, icon, current, onSelect }: { text: string; icon?: string; current: boolean; onSelect: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onSelect);
  return (
    <nldd-step-bar-item
      ref={ref}
      text={text}
      button
      status={current ? 'current' : 'future'}
      {...(icon ? { icon } : {})}
    />
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-search-field
      ref={ref}
      size="sm"
      width="190px"
      value={value}
      placeholder="Zoek op naam of rol"
      accessible-label="Zoek op naam of rol"
    />
  );
}

function DownloadMenu({ weergave, onPick }: { weergave: Weergave; onPick: (kind: string) => void }) {
  const triggerId = useId();
  const menuRef = useRef<HTMLElement>(null);
  useNlddEvent(menuRef, 'select', (ev: Event) => {
    const item = (ev.target as Element | null)?.closest?.('nldd-menu-item');
    const kind = item?.getAttribute('value');
    if (kind) onPick(kind);
  });
  return (
    <>
      <NlddButton id={triggerId} variant="secondary" size="sm" startIcon="download" text="Downloaden" compactBelowSm />
      <nldd-menu ref={menuRef} anchor={triggerId}>
        {weergave === 'plaat' ? (
          <>
            <nldd-menu-item value="svg" text="SVG" details="vector, om te bewerken" />
            <nldd-menu-item value="png" text="PNG" details="afbeelding" />
            <nldd-menu-item value="pdf" text="PDF" details="A4, om te printen" />
          </>
        ) : (
          <nldd-menu-item value="csv" text="CSV" details="de lijst, voor Excel" />
        )}
      </nldd-menu>
    </>
  );
}

function Legend() {
  return (
    <nldd-container layout="wrap" gap="12" aria-label="Legenda">
      {EDGE_LEGEND.map(({ kind, text }) => (
        <nldd-text key={kind} size="sm" color="secondary">
          <svg viewBox="0 0 34 10" data-orgplaat-swatch="" aria-hidden="true">
            <line x1="1" y1="5" x2="33" y2="5" className={edgeClass(kind)} />
          </svg>
          <span>{text}</span>
        </nldd-text>
      ))}
      <nldd-text size="sm" color="secondary">
        <p>vak = wie stuurt</p>
      </nldd-text>
      <nldd-text size="sm" color="secondary">
        <p>stip = werkgever:</p>
      </nldd-text>
      {DOT_LEGEND.map((emp) => (
        <nldd-text key={emp} size="sm" color="secondary">
          <EmpDot emp={emp} /> {EMP[emp]}
        </nldd-text>
      ))}
    </nldd-container>
  );
}

export default function OrgPlaatPage() {
  const isPhone = useIsPhone();
  const { data, isLoading, error } = useOrgplaten();
  const { slug } = useParams<{ slug?: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const names = pick<Namen>(params.get('namen'), NAMEN, 'alle');
  const weergave = pick<Weergave>(params.get('weergave'), WEERGAVEN, 'plaat');
  const sort = pick<SortKey>(params.get('sorteer'), SORT_KEYS, 'plek');
  const werkgever = pick(params.get('werkgever'), EMP_FILTER, '');
  const plekParam = params.get('plek') ?? '';
  const query = params.get('zoek') ?? '';

  /** Change some choices in the URL; defaults are left out so a link stays short. */
  const update = useCallback(
    (patch: Record<string, string>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const defaults: Record<string, string> = { namen: 'alle', weergave: 'plaat', sorteer: 'plek' };
          for (const [k, v] of Object.entries(patch)) {
            if (!v || v === defaults[k]) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const platen: OrgPlaat[] = useMemo(() => data?.platen ?? [], [data]);
  const plates = useMemo(() => platen.map(toPlate), [platen]);
  const index = indexForSlug(platen, slug);
  const plate = index >= 0 ? plates[index] : undefined;
  const newest = newestIndex(platen);

  const goTo = useCallback(
    (i: number) => {
      if (i < 0 || i >= platen.length) return;
      const search = params.toString();
      navigate(`${BASE_PATH}/${encodeURIComponent(platen[i].slug)}${search ? '?' + search : ''}`);
    },
    [navigate, platen, params],
  );

  // the plate: one renderer on one svg, for as long as the page is open
  const svgRef = useRef<SVGSVGElement>(null);
  const scopeRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<OrgPlaatRenderer | null>(null);
  useEffect(() => {
    if (!svgRef.current || !plates.length) return;
    rendererRef.current ??= new OrgPlaatRenderer(svgRef.current);
    rendererRef.current.setPlates(plates);
  }, [plates]);
  useEffect(() => {
    rendererRef.current?.setNames(names);
  }, [names, plates]);
  useEffect(() => {
    const r = rendererRef.current;
    if (r && index >= 0) r.go(index, r.index >= 0);
  }, [index, plates]);
  useEffect(() => () => rendererRef.current?.destroy(), []);

  const hits = useMemo(() => (plate ? searchHits(plate, names, query) : []), [plate, names, query]);
  const searching = weergave === 'plaat' && query.trim() !== '';
  useEffect(() => {
    rendererRef.current?.setHits(searching ? hits : null);
  }, [hits, searching, index]);
  useEffect(() => {
    if (searching) rendererRef.current?.scrollToFirstHit();
    // only when the search itself changes, not on every plate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // places of this plate; a place that is not on it is dropped from the link
  const places = useMemo(() => (plate ? placeOptions(plate) : []), [plate]);
  const plek = places.some((p) => p.id === plekParam) ? plekParam : '';
  useEffect(() => {
    if (plate && plekParam && !plek) update({ plek: '' });
  }, [plate, plekParam, plek, update]);

  const list = useMemo(
    () => (plate ? listRows(plate, { names, plek, werkgever, query, sort }) : null),
    [plate, names, plek, werkgever, query, sort],
  );

  // arrow keys page through the plates, unless a control has focus (it has its own keys)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target !== document.body && ev.target !== document.documentElement) return;
      if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
        ev.preventDefault();
        goTo(index + 1);
      }
      if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
        ev.preventDefault();
        goTo(index - 1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [goTo, index]);

  const scenarioIdx = platen.map((p, i) => (p.soort === 'scenario' ? i : -1)).filter((i) => i >= 0);
  const lastScenarioRef = useRef<number>(-1);
  if (plate?.meta.soort === 'scenario') lastScenarioRef.current = index;
  const scenarioTarget = lastScenarioRef.current >= 0 ? lastScenarioRef.current : scenarioIdx[0];

  const title = plate ? (index === newest && plate.meta.soort === 'gedateerd' ? 'Nu · ' : '') + plate.meta.titel : '';

  const onDownload = useCallback(
    (kind: string) => {
      if (!plate) return;
      const base = `orgplaat-${plate.meta.slug}${names === 'alle' ? '' : '-' + names}`;
      if (kind === 'csv') {
        if (!list) return;
        saveFile(base + (plek ? '-' + plek : '') + '.csv', new Blob([listCsv(list.rows)], { type: 'text/csv;charset=utf-8' }));
        return;
      }
      const svg = svgRef.current;
      const scope = scopeRef.current;
      if (!svg || !scope) return;
      const suffix = names === 'abd' ? ' · alleen ABD-namen' : names === 'aantallen' ? ' · aantallen' : '';
      void downloadPlate(kind as PlateFormat, svg, scope, `Orgplaat · ${title}${suffix}`, base);
    },
    [plate, names, list, plek, title],
  );

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (error)
    return <nldd-inline-dialog variant="alert" text="Kon de orgplaten niet ophalen." />;
  if (!plate)
    return <EmptyState icon="tree-structure" title="Er is nog geen orgplaat." />;

  const dated = platen.map((p, i) => ({ p, i })).filter(({ p }) => p.soort === 'gedateerd');
  const stepCurrent = plate.meta.soort === 'scenario' ? 'straks' : plate.meta.slug;
  const caption = (names !== 'alle' && plate.meta.bijschrift_abd) || plate.meta.bijschrift;
  const zonderPlek = data?.kan_bewerken ? plate.meta.zonder_plek : [];
  const plekLabel = plek && plate.map[plek] ? boxLabel(plate.map[plek]) : '';

  const canEdit = !!data?.kan_bewerken;
  const openEditor = () => navigate(`${BASE_PATH}/${encodeURIComponent(plate.meta.slug)}/bewerken`);
  const weergaveToggle = (
    <ViewToggle
      variant="text"
      accessibleLabel="Weergave"
      value={weergave}
      onChange={(v) => update({ weergave: v })}
      options={WEERGAVE_OPTIONS}
    />
  );
  const namenToggle = (
    <ViewToggle
      variant="text"
      accessibleLabel="Namen"
      value={names}
      onChange={(v) => update({ namen: v })}
      options={NAMEN_OPTIONS}
    />
  );
  const plekOptions = [
    { value: '', label: 'Alle plekken' },
    ...places.map((o) => ({ value: o.id, label: '  '.repeat(o.depth) + o.label })),
  ];
  const isList = weergave === 'lijst';
  const downloads = isList
    ? [{ kind: 'csv', text: 'Downloaden als CSV' }]
    : ['svg', 'png', 'pdf'].map((kind) => ({ kind, text: `Downloaden als ${kind.toUpperCase()}` }));
  const treffers = searching && (
    <nldd-text size="sm" color="secondary">
      <p>{hits.length === 1 ? '1 treffer' : `${hits.length} treffers`}</p>
    </nldd-text>
  );

  return (
    <div data-orgplaat="" ref={scopeRef}>
      <nldd-container gap="24">
        <nldd-container gap="16">
          <nldd-container layout="row" gap="12" vertical-alignment="center">
            <NlddIconButton
              icon="chevron-left"
              accessibleLabel="Vorige versie"
              disabled={index === 0}
              onClick={() => goTo(index - 1)}
            />
            {/* the step bar takes what the buttons leave; without it, it gets an
                even share and its compact label runs over the arrows */}
            <nldd-container grow width="0">
              <nldd-step-bar accessible-label="Versies">
                {dated.map(({ p, i }) => (
                  <StepItem
                    key={p.id}
                    text={p.nav + (i === newest ? ' (nu)' : '')}
                    current={stepCurrent === p.slug}
                    onSelect={() => goTo(i)}
                  />
                ))}
                {scenarioIdx.length > 0 && (
                  <StepItem
                    text="Straks?"
                    icon="circle-dashed"
                    current={stepCurrent === 'straks'}
                    onSelect={() => goTo(scenarioTarget)}
                  />
                )}
              </nldd-step-bar>
            </nldd-container>
            <NlddIconButton
              icon="chevron-right"
              accessibleLabel="Volgende versie"
              disabled={index === platen.length - 1}
              onClick={() => goTo(index + 1)}
            />
          </nldd-container>

          {scenarioIdx.length > 1 && plate.meta.soort === 'scenario' && (
            <ViewToggle
              variant="text"
              accessibleLabel="Scenario"
              value={plate.meta.slug}
              onChange={(s) => goTo(platen.findIndex((p) => p.slug === s))}
              options={scenarioIdx.map((i) => ({ value: platen[i].slug, label: platen[i].nav, icon: null }))}
            />
          )}

          {isPhone ? (
            <>
              <nldd-container layout="row" gap="8" vertical-alignment="center">
                {weergaveToggle}
                <nldd-spacer direction="horizontal" size="flexible" />
                <ActionMenu
                  accessibleLabel="Acties voor deze plaat"
                  actions={[
                    ...downloads.map(({ kind, text }) => ({ text, icon: 'download', onSelect: () => onDownload(kind) })),
                    ...(canEdit ? [{ text: 'Bewerken', icon: 'pencil', onSelect: openEditor }] : []),
                  ]}
                />
              </nldd-container>
              <ListTopBar
                search={query}
                onSearch={(v) => update({ zoek: v })}
                placeholder="Zoek op naam of rol"
                activeFilters={(isList ? [names !== 'alle', plek, werkgever] : [names !== 'alle']).filter(Boolean).length}
                filters={
                  <>
                    <nldd-form-field label="Namen">{namenToggle}</nldd-form-field>
                    {isList && (
                      <>
                        <Select
                          label="Plek"
                          compact
                          value={plek}
                          onChange={(e) => update({ plek: e.target.value })}
                          options={plekOptions}
                        />
                        <Select
                          label="Werkgever"
                          compact
                          value={werkgever}
                          onChange={(e) => update({ werkgever: e.target.value })}
                          options={WERKGEVER_OPTIONS}
                        />
                        <Select
                          label="Sorteren op"
                          compact
                          value={sort}
                          onChange={(e) => update({ sorteer: e.target.value })}
                          options={SORT_OPTIONS}
                        />
                      </>
                    )}
                  </>
                }
              />
              {treffers}
            </>
          ) : (
            <nldd-container layout="wrap" gap="12" vertical-alignment="center">
              {weergaveToggle}
              <nldd-text size="sm" color="secondary">
                <p>Namen</p>
              </nldd-text>
              {namenToggle}
              {weergave === 'lijst' && (
                <>
                  <Select
                    size="sm"
                    width="210px"
                    aria-label="Plek"
                    value={plek}
                    onChange={(e) => update({ plek: e.target.value })}
                    options={plekOptions}
                  />
                  <Select
                    size="sm"
                    width="150px"
                    aria-label="Werkgever"
                    value={werkgever}
                    onChange={(e) => update({ werkgever: e.target.value })}
                    options={WERKGEVER_OPTIONS}
                  />
                </>
              )}
              <SearchField value={query} onChange={(v) => update({ zoek: v })} />
              {treffers}
              {weergave === 'lijst' && (
                <>
                  <nldd-text size="sm" color="secondary">
                    <p>Sorteren op</p>
                  </nldd-text>
                  <Select
                    size="sm"
                    width="120px"
                    aria-label="Sorteren op"
                    value={sort}
                    onChange={(e) => update({ sorteer: e.target.value })}
                    options={SORT_OPTIONS}
                  />
                </>
              )}
              <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
                <DownloadMenu weergave={weergave} onPick={onDownload} />
                {canEdit && (
                  <NlddButton
                    variant="secondary"
                    size="sm"
                    startIcon="pencil"
                    text="Bewerken"
                    compactBelowSm
                    onClick={openEditor}
                  />
                )}
              </nldd-container>
            </nldd-container>
          )}
        </nldd-container>

        {zonderPlek.length > 0 && (
          <nldd-inline-dialog
            text="Zonder plek op deze plaat"
            supporting-text={zonderPlek.map((z) => z.naam).join(', ')}
          />
        )}

        {/* The svg stays mounted in both views: going to another plate animates, it never rebuilds. */}
        <div hidden={orUndef(weergave !== 'plaat')}>
          <nldd-box background="base">
            <div data-orgplaat-stage="">
              <svg ref={svgRef} role="img" aria-label={title} />
            </div>
          </nldd-box>
        </div>

        {weergave === 'lijst' && list && (
          <OrgPlaatList result={list} plekLabel={plekLabel} werkgever={werkgever} query={query} />
        )}

        <nldd-container gap="8">
          <nldd-title size="display-4">
            <h2>
              {title}
              {plate.meta.soort === 'scenario' && <nldd-tag data-orgplaat-tag="" text="voorstel" />}
            </h2>
          </nldd-title>
          <Caption text={caption} />
        </nldd-container>
        <Legend />
      </nldd-container>
    </div>
  );
}

export { OrgPlaatPage };
