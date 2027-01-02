import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Icon } from '@/components/nldd/Icon';
import { eventValue, orUndef, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import {
  useUpdateInitiatief,
  useUpdateInitiatiefSettings,
} from '@/hooks/useInitiatieven';
import type { InitiatiefDetail, InitiatiefSettingsUpdate, InitiatiefUpdate } from '@/types';
import { MattermostChannelsSection } from '@/components/mattermost/MattermostChannelsSection';
import { AbonnementenSection } from '@/components/parlementair/AbonnementenSection';
import { SignaalcontextSection } from '@/components/parlementair/SignaalcontextSection';
import { ColumnsManager } from '@/components/leads/ColumnsManager';
import { InitiatiefKleurPicker } from './InitiatiefKleurPicker';
import { InstellingenBlok, InstellingenGroep } from '@/components/common/InstellingenBlok';
import { RollenImportExport } from './rollen/RollenImportExport';
import { CasusSoortenBeheer } from './CasusSoortenBeheer';
import { CasusFunnelEditor } from './CasusFunnelEditor';
import { useCasusSoorten } from '@/hooks/useCasusSoorten';
import { usePermissions } from '@/hooks/usePermissions';
import { NlddButton } from '@/components/nldd/NlddButton';
import { EisenLijst } from './EisenLijst';
import { StartvragenEditor } from './StartvragenEditor';
import { OverleggenEditor } from './OverleggenEditor';
import { useFormCheck } from '@/hooks/useFormCheck';
import { Input } from '@/components/common/Input';

/**
 * The "Instellingen" tab: things set once. Name, description and color are
 * edited in place here, which replaces the separate edit dialog the old
 * modal needed because it had no room left. Contributors may change those;
 * everything below them is the eigenaar's.
 *
 * De onderdelen staan per onderwerp bij elkaar: algemeen, beleid, Mattermost,
 * leads, casussen, rollen. Elk onderdeel is een inklapbaar blok met de stand van zaken in de kop:
 * dicht is de tab een overzicht, en je klapt open wat je wilt aanpassen.
 */
export function InitiatiefInstellingen({ initiatief }: { initiatief: InitiatiefDetail }) {
  const isEigenaar = initiatief.access_level === 'eigenaar';
  const canEdit = isEigenaar || initiatief.access_level === 'contributor';
  const open = new URLSearchParams(useLocation().search).get('open');
  const eigenDod = initiatief.dod_items ?? [];
  const dodSamenvatting = eigenDod.length
    ? `${eigenDod.length} ${eigenDod.length === 1 ? 'eis' : 'eisen'}`
    : `standaardlijst, ${initiatief.dod_standaard?.length ?? 0} eisen`;

  const { data: soorten } = useCasusSoorten(isEigenaar ? initiatief.id : null);
  const aantalSoorten = soorten?.length ?? 0;
  const aantalCriteria = initiatief.acceptatiecriteria?.length ?? 0;
  const aantalVragen = initiatief.startvragen?.length ?? 0;
  const criteriaSamenvatting = `${aantalVragen} ${aantalVragen === 1 ? 'vraag' : 'vragen'} · ${
    aantalCriteria ? `${aantalCriteria} ${aantalCriteria === 1 ? 'criterium' : 'criteria'}` : 'nog geen criteria'
  } voor satellietcasussen`;

  return (
    <nldd-container gap="24">
      {canEdit && (
        <InstellingenGroep titel="Algemeen">
          <InstellingenBlok icon="pencil" titel="Naam en beschrijving" samenvatting={initiatief.naam}>
            <GeneralSettings initiatief={initiatief} />
          </InstellingenBlok>
          {isEigenaar && (
            <InstellingenBlok
              icon="globe"
              titel="Publieke pagina"
              samenvatting={initiatief.public_page_enabled ? `aan, op /c/${initiatief.slug}` : 'uit'}
            >
              <PubliekePaginaSettings initiatief={initiatief} />
            </InstellingenBlok>
          )}
        </InstellingenGroep>
      )}
      {canEdit && (
        <>
          <InstellingenGroep titel="Beleid">
            <InstellingenBlok
              icon="search"
              titel="Zoektermen"
              samenvatting="waar we op letten in Kamerstukken en nieuws"
              defaultOpen={open === 'zoektermen'}
            >
              <AbonnementenSection initiatiefId={initiatief.id} />
            </InstellingenBlok>
            <InstellingenBlok icon="ai" titel="Uitleg voor de beoordeling" samenvatting="wat erbij hoort en wat niet">
              <SignaalcontextSection initiatiefId={initiatief.id} />
            </InstellingenBlok>
          </InstellingenGroep>
          <InstellingenGroep titel="Mattermost">
            <InstellingenBlok icon="megaphone" titel="Kanalen" samenvatting="wat Bouwmeester waar meldt">
              <MattermostChannelsSection scope={{ type: 'initiatief', id: initiatief.id }} kanBeheren />
            </InstellingenBlok>
          </InstellingenGroep>
        </>
      )}
      {isEigenaar && (
        <InstellingenGroep titel="Leads">
          <InstellingenBlok icon="columns-3" titel="Fases van een lead">
            <ColumnsManager initiatiefId={initiatief.id} />
          </InstellingenBlok>
          <InstellingenBlok icon="person-badge-plus" titel="Aanpak en scores" samenvatting={initiatief.funnel_enabled ? 'aan' : 'uit'}>
            <LeadScoreSettings initiatief={initiatief} />
          </InstellingenBlok>
        </InstellingenGroep>
      )}
      {isEigenaar && (
        <InstellingenGroep titel="Casussen">
          <InstellingenBlok icon="sparkles" titel="Werken met casussen" samenvatting={initiatief.casussen_enabled ? 'aan' : 'uit'}>
            <CasussenSchakelaar initiatief={initiatief} />
          </InstellingenBlok>
          {initiatief.casussen_enabled && (
            <>
              <InstellingenBlok
                icon="columns-3"
                titel="Fases van een casus"
                samenvatting={`${initiatief.casus_fases?.length ?? 0} fases${initiatief.casus_fases_is_voorstel === false ? '' : ' · voorstel'}`}
              >
                <CasusFunnelEditor initiatief={initiatief} />
              </InstellingenBlok>
              <InstellingenBlok icon="check-mark-circle" titel="Casus starten" samenvatting={criteriaSamenvatting}>
                <CasusStartenSettings initiatief={initiatief} />
              </InstellingenBlok>
              <InstellingenBlok icon="check-list" titel="Definition of Done" samenvatting={dodSamenvatting}>
                <DodSettings initiatief={initiatief} />
              </InstellingenBlok>
              <InstellingenBlok
                icon="tag"
                titel="Casussoorten"
                samenvatting={aantalSoorten ? `${aantalSoorten} ${aantalSoorten === 1 ? 'soort' : 'soorten'}` : 'nog geen soorten'}
              >
                <CasusSoortenBeheer initiatiefId={initiatief.id} />
              </InstellingenBlok>
              {/* Voor de weergave RegelRitme: de vaste overleggen. De open punten en de
                  wensen pas je op die tab zelf aan. */}
              <InstellingenBlok
                icon="calendar"
                titel="Ritme"
                samenvatting={
                  initiatief.overleggen?.length
                    ? `${initiatief.overleggen.length} ${initiatief.overleggen.length === 1 ? 'overleg' : 'overleggen'}`
                    : 'nog geen overleggen'
                }
              >
                <OverleggenEditor initiatief={initiatief} />
              </InstellingenBlok>
            </>
          )}
        </InstellingenGroep>
      )}
      {/* Importeren mag een bijdrager ook, aan- en uitzetten alleen de eigenaar. */}
      {canEdit && (isEigenaar || initiatief.rollen_enabled) && (
        <InstellingenGroep titel="Rollen">
          {isEigenaar && (
            <InstellingenBlok icon="person-text-rectangle" titel="Werken met rollen" samenvatting={initiatief.rollen_enabled ? 'aan' : 'uit'}>
              <RollenSchakelaar initiatief={initiatief} />
            </InstellingenBlok>
          )}
          {initiatief.rollen_enabled && (
            <InstellingenBlok icon="arrow-up-arrow-down" titel="Importeren en exporteren">
              <RollenImportExport initiatief={initiatief} canEdit />
            </InstellingenBlok>
          )}
        </InstellingenGroep>
      )}
    </nldd-container>
  );
}

function savedForm(initiatief: InitiatiefDetail): InitiatiefUpdate {
  return {
    naam: initiatief.naam,
    beschrijving: initiatief.beschrijving ?? '',
    kleur: initiatief.kleur,
  };
}

function GeneralSettings({ initiatief }: { initiatief: InitiatiefDetail }) {
  const updateMutation = useUpdateInitiatief();
  const saved = savedForm(initiatief);
  const [form, setForm] = useState<InitiatiefUpdate>(saved);

  // Follow the server when the saved values change (after our own save, or a
  // refetch), so "Bewaar" goes back to disabled.
  const savedKey = `${saved.naam}|${saved.beschrijving}|${saved.kleur ?? ''}`;
  useEffect(() => {
    setForm(savedForm(initiatief));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const { errors, check } = useFormCheck({ naam: !form.naam?.trim() && 'Een naam moet ingevuld zijn.' });

  const dirty =
    form.naam !== saved.naam ||
    (form.beschrijving ?? '') !== (saved.beschrijving ?? '') ||
    form.kleur !== saved.kleur;

  const canEdit =
    initiatief.access_level === 'eigenaar' || initiatief.access_level === 'contributor';
  if (!canEdit) return null;

  return (
    <nldd-container gap="16">
      <Input
        label="Naam"
        value={form.naam || ''}
        onChange={(e) => setForm((f) => ({ ...f, naam: e.target.value }))}
        required
        error={errors.naam}
      />
      <RichTextFormField
        label="Beschrijving"
        value={form.beschrijving || ''}
        onChange={(value) => setForm((f) => ({ ...f, beschrijving: value }))}
        rows={3}
      />
      <nldd-form-field label="Kleur">
        <InitiatiefKleurPicker value={form.kleur} onChange={(kleur) => setForm((f) => ({ ...f, kleur }))} />
      </nldd-form-field>
      <nldd-container layout="row" gap="8" horizontal-alignment="right">
        <NlddButton variant="secondary" size="sm" disabled={!dirty} onClick={() => setForm(saved)} text="Herstel" />
        <NlddButton
          size="sm"
          loading={updateMutation.isPending}
          disabled={!dirty}
          onClick={() => check() && updateMutation.mutate({ id: initiatief.id, data: form })}
          text="Bewaar"
        />
      </nldd-container>
    </nldd-container>
  );
}

/**
 * Wat je doorloopt als je een casus start, op één plek: de startvragen (per
 * initiatief te beheren, StartvragenEditor; de vraag naar intern of
 * satelliet ligt vast) en de acceptatiecriteria voor satellietcasussen, die het initiatief
 * zelf beheert. Bij een satellietcasus vink je die per casus af, met een
 * uitleg per criterium. Anders dan de DoD is er geen standaardlijst.
 */
function CasusStartenSettings({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  const geldend = initiatief.acceptatiecriteria ?? [];
  const [items, setItems] = useState<string[]>(geldend);
  // Na opslaan of een herlaadactie de lijst van de server volgen.
  const geldendKey = JSON.stringify(geldend);
  useEffect(() => {
    setItems(JSON.parse(geldendKey) as string[]);
  }, [geldendKey]);

  const schoon = items.map((x) => x.trim()).filter(Boolean);
  const dirty = JSON.stringify(schoon) !== geldendKey;

  return (
    <nldd-container gap="20">
      <nldd-container gap="8">
        <nldd-text size="sm" weight="bold"><p>Startvragen</p></nldd-text>
        <nldd-text size="sm" color="secondary">
          <p>
            Bij Nieuwe casus en Casus starten beantwoord je deze vragen. Per vraag kies je het soort antwoord, of
            hij verplicht is en of het antwoord op het casuskaartje komt. Een casus houdt de vragen zoals ze bij
            zijn start luidden.
          </p>
        </nldd-text>
        <StartvragenEditor initiatief={initiatief} />
      </nldd-container>
      <nldd-container gap="12">
        <nldd-text size="sm" weight="bold"><p>Acceptatiecriteria voor satellietcasussen</p></nldd-text>
        <nldd-text size="sm" color="secondary">
          <p>
            Alleen bij een satellietcasus loop je deze lijst na: per criterium een vinkje en een uitleg of
            opmerking. Bij een interne casus niet.
          </p>
        </nldd-text>
        <EisenLijst
          items={items}
          onChange={setItems}
          naam="Criterium"
          placeholder="Nieuw criterium, bijvoorbeeld: er is een partner die meedoet"
          leeg="Nog geen criteria. Voeg er hieronder een toe."
          nieuwLabel="Nieuw criterium"
        />
        <nldd-container layout="row" gap="8" horizontal-alignment="right">
          <NlddButton variant="secondary" size="sm" disabled={!dirty} onClick={() => setItems(geldend)} text="Herstel" />
          <NlddButton
            size="sm"
            onClick={() => settingsMutation.mutate({ id: initiatief.id, data: { acceptatiecriteria: schoon } })}
            loading={settingsMutation.isPending}
            disabled={!dirty}
            text="Bewaar"
          />
        </nldd-container>
      </nldd-container>
    </nldd-container>
  );
}

/**
 * De schakelaar voor casussen. Aan: de tabs RegelReis,
 * Backlog en RegelRitme, de casusblokken in de instellingen en "Casus
 * starten" op een lead in de startkolom. Uit verbergt alleen; bestaande
 * casussen blijven.
 */
function CasussenSchakelaar({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  return (
    <ToggleRow
      icon="sparkles"
      label="Werken met casussen"
      description="Een lead in de startkolom wordt een casus, met onderzoeksvragen en taken. Uitzetten verbergt de casussen; ze blijven bewaard."
      enabled={initiatief.casussen_enabled}
      onToggle={() =>
        settingsMutation.mutate({
          id: initiatief.id,
          data: { casussen_enabled: !initiatief.casussen_enabled },
        })
      }
      loading={settingsMutation.isPending}
    />
  );
}

/**
 * De schakelaar voor rollen. Aan: op de tab Mensen de rollen van het initiatief en het werk per
 * persoon. Uit verbergt alleen; de rollen blijven.
 */
function RollenSchakelaar({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  return (
    <ToggleRow
      icon="person-text-rectangle"
      label="Werken met rollen"
      description="Rollen met een doel, waarop ze aanspreekbaar zijn en een domein, en per persoon wat die draagt. Uitzetten verbergt de rollen; ze blijven bewaard."
      enabled={!!initiatief.rollen_enabled}
      onToggle={() =>
        settingsMutation.mutate({
          id: initiatief.id,
          data: { rollen_enabled: !initiatief.rollen_enabled },
        })
      }
      loading={settingsMutation.isPending}
    />
  );
}

/** De publieke pagina: een eigen adres, en aan of uit. Alleen de eigenaar. */
function PubliekePaginaSettings({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  const [pendingPublic, setPendingPublic] = useState(false);
  const [slugDraft, setSlugDraft] = useState(initiatief.slug ?? '');
  const [slugError, setSlugError] = useState<string | null>(null);

  const save = (data: InitiatiefSettingsUpdate) =>
    settingsMutation.mutateAsync({ id: initiatief.id, data });

  const { isSuperAdmin } = usePermissions();

  const handlePublicToggle = () => {
    if (initiatief.public_page_enabled) {
      // Turning off — no confirmation needed.
      save({ public_page_enabled: false }).catch(() => undefined);
    } else {
      setPendingPublic(true);
    }
  };

  const confirmPublicEnable = async () => {
    try {
      await save({ public_page_enabled: true });
    } catch {
      // The toast says why; the page stays off.
    }
    setPendingPublic(false);
  };

  const publicUrl = initiatief.slug ? `/c/${initiatief.slug}` : null;

  return (
    <nldd-container gap="12">
      <ToggleRow
        icon="globe"
        label="Publieke pagina aanzetten"
        description={
          publicUrl && !initiatief.public_page_enabled && !isSuperAdmin
            ? 'Een systeembeheerder zet de pagina aan.'
            : publicUrl
            ? `Iedereen met de link kan de pagina zien: ${publicUrl}`
            : 'Kies eerst een webadres, dan kun je de pagina aanzetten.'
        }
        enabled={initiatief.public_page_enabled}
        onToggle={handlePublicToggle}
        loading={settingsMutation.isPending}
        disabled={!publicUrl || (!initiatief.public_page_enabled && !isSuperAdmin)}
      />

      <nldd-container gap="6">
        <nldd-form-field label="Webadres" supporting-label="het laatste deel van het webadres">
          {initiatief.slug ? (
            initiatief.public_page_enabled ? (
              <nldd-link
                href={`/c/${initiatief.slug}`}
                target="_blank"
                size="sm"
                text={`/c/${initiatief.slug}`}
                end-icon="external-link"
              />
            ) : (
              <nldd-text size="sm"><p>/c/{initiatief.slug}</p></nldd-text>
            )
          ) : (
            <nldd-container gap="6">
              <nldd-text size="xs" color="secondary">
                <p>
                  Nog geen webadres. Kies kleine letters, cijfers en
                  streepjes (bv. <code>regelrecht</code>).
                </p>
              </nldd-text>
              <nldd-container layout="row" gap="8" vertical-alignment="top">
                <nldd-text size="sm" color="secondary"><p>/c/</p></nldd-text>
                <nldd-container grow width="0">
                  <SlugDraftField
                    value={slugDraft}
                    onChange={(v) => {
                      setSlugDraft(v.toLowerCase());
                      setSlugError(null);
                    }}
                  />
                </nldd-container>
                <NlddButton
                  size="sm"
                  onClick={async () => {
                    const trimmed = slugDraft.trim();
                    if (!trimmed) {
                      setSlugError('Een webadres moet ingevuld zijn.');
                      return;
                    }
                    try {
                      await save({ slug: trimmed });
                    } catch (err) {
                      const msg =
                        err instanceof Error ? err.message : 'Opslaan is niet gelukt';
                      setSlugError(msg);
                    }
                  }}
                  loading={settingsMutation.isPending}
                  text="Instellen"
                />
              </nldd-container>
              {slugError && <nldd-text size="xs" color="critical"><p>{slugError}</p></nldd-text>}
            </nldd-container>
          )}
        </nldd-form-field>
      </nldd-container>

      <ConfirmDialog
        open={pendingPublic}
        onClose={() => setPendingPublic(false)}
        onConfirm={confirmPublicEnable}
        title="Publieke pagina aanzetten"
        confirmLabel="Zet aan"
        loading={settingsMutation.isPending}
      >
        Iedereen met de link <code>/c/{initiatief.slug}</code> kan straks de
        naam, beschrijving en gepubliceerde updates van dit initiatief zien.
        Leads, scores en belanghebbenden blijven binnen. Doorgaan?
      </ConfirmDialog>
    </nldd-container>
  );
}

/** Aanpak en drie scores op een lead, met eigen namen voor de scores. Alleen de eigenaar. */
function LeadScoreSettings({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  const [scoreLabels, setScoreLabels] = useState({
    score_strategisch_label: initiatief.score_strategisch_label ?? '',
    score_politiek_label: initiatief.score_politiek_label ?? '',
    score_positie_label: initiatief.score_positie_label ?? '',
  });

  const save = (data: InitiatiefSettingsUpdate) =>
    settingsMutation.mutateAsync({ id: initiatief.id, data });

  const persistLabels = (labels: typeof scoreLabels) => {
    save({
      score_strategisch_label: labels.score_strategisch_label || null,
      score_politiek_label: labels.score_politiek_label || null,
      score_positie_label: labels.score_positie_label || null,
    }).catch(() => undefined);
  };

  return (
    <nldd-container gap="12">
      <ToggleRow
        icon="person-badge-plus"
        label="Aanpak en scores op leads tonen"
        description="Aanpak en drie scores (strategisch/politiek/positie) op leads in dit initiatief."
        enabled={initiatief.funnel_enabled}
        onToggle={() =>
          save({ funnel_enabled: !initiatief.funnel_enabled }).catch(() => undefined)
        }
        loading={settingsMutation.isPending}
      />

      {initiatief.funnel_enabled && (
        <nldd-container gap="8" padding-top="8">
          <nldd-text size="xs" color="secondary">
            <p>
              Optionele eigen labels voor de drie funnel-scores. Leeg laten
              gebruikt de standaard.
            </p>
          </nldd-text>
          <nldd-container layout="grid" column-count={3} sm-column-count={1} gap="8">
            {(
              [
                ['score_strategisch_label', 'Strategisch belang'],
                ['score_politiek_label', 'Politiek belang'],
                ['score_positie_label', 'Positie / omgeving'],
              ] as const
            ).map(([key, fallback]) => (
              <nldd-form-field key={key} label={fallback}>
                <ScoreLabelField
                  value={scoreLabels[key]}
                  placeholder={fallback}
                  onCommit={(v) => {
                    const next = { ...scoreLabels, [key]: v };
                    setScoreLabels(next);
                    persistLabels(next);
                  }}
                />
              </nldd-form-field>
            ))}
          </nldd-container>
        </nldd-container>
      )}
    </nldd-container>
  );
}

/** Controlled `nldd-text-field` for the slug draft (before it is saved). */
function SlugDraftField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-text-field
      ref={ref}
      value={value}
      placeholder="regelrecht"
      accessible-label="Webadres"
    />
  );
}

/** A score-label field: value commits on `change` (blur/Enter), matching the previous onBlur-persist behaviour. */
function ScoreLabelField({
  value,
  placeholder,
  onCommit,
}: {
  value: string;
  placeholder: string;
  onCommit: (v: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onCommit(eventValue(e)), [onCommit]));
  return <nldd-text-field ref={ref} size="sm" placeholder={placeholder} accessible-label={placeholder} />;
}

/**
 * A labelled row with a switch. `nldd-switch-field` has no supporting-text
 * slot for a description line, so this composes the bare `nldd-switch`
 * control with the label/description markup the row already needs, rather
 * than fighting the field variant's fixed layout.
 */
function ToggleRow({
  icon,
  label,
  description,
  enabled,
  onToggle,
  loading,
  disabled,
}: {
  icon: string;
  label: string;
  description: string;
  enabled: boolean;
  onToggle: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLElement & { checked?: boolean }>(null);
  // The switch flips itself. Put it back to what is saved: after cancelling or
  // a failed save it would otherwise show a setting that does not hold. A save
  // that works changes `enabled`, and React sets the switch with it.
  useNlddEvent(ref, 'change', () => {
    if (ref.current) ref.current.checked = enabled;
    onToggle();
  });

  return (
    <nldd-container layout="row" gap="12" vertical-alignment="top">
      {/* The label block takes what the switch does not need. `fit-content`
          on its own makes a container collapse to its narrowest word, which
          set this label one letter per line. */}
      <nldd-container grow width="0" layout="row" gap="8" vertical-alignment="top">
        <Icon name={icon} size="sm" />
        <nldd-container grow width="0" gap="0">
          <nldd-text size="sm" weight="medium"><p>{label}</p></nldd-text>
          <nldd-text size="xs" color="secondary"><p>{description}</p></nldd-text>
        </nldd-container>
      </nldd-container>
      <nldd-switch
        ref={ref}
        checked={orUndef(enabled)}
        {...(loading || disabled ? { disabled: true } : {})}
        accessible-label={label}
      />
    </nldd-container>
  );
}

/**
 * Definition of Done: de teamstandaard waar een onderzoeksvraag aan moet
 * voldoen voordat hij af is. Bij het afronden komt deze lijst als checklist.
 *
 * Zolang het initiatief geen eigen lijst heeft, geldt de standaardlijst van
 * Bouwmeester. Die staat hier gewoon in beeld en is aan te passen: opslaan
 * maakt er de lijst van dit initiatief van. "Terug naar de standaardlijst"
 * maakt de eigen lijst weer leeg. Eigenaar-only, net als de andere
 * instellingen.
 */
function DodSettings({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  const eigen = initiatief.dod_items ?? [];
  const standaard = initiatief.dod_standaard ?? [];
  const volgtStandaard = eigen.length === 0;
  const geldend = volgtStandaard ? standaard : eigen;

  const [items, setItems] = useState<string[]>(geldend);
  // Na opslaan of een herlaadactie de lijst van de server volgen.
  const geldendKey = JSON.stringify(geldend);
  useEffect(() => {
    setItems(JSON.parse(geldendKey) as string[]);
  }, [geldendKey]);

  const schoon = items.map((x) => x.trim()).filter(Boolean);
  const dirty = JSON.stringify(schoon) !== JSON.stringify(geldend);
  const gelijkAanStandaard = JSON.stringify(schoon) === JSON.stringify(standaard);

  // Gelijk aan de standaard: niets eigens opslaan, dan volgt het initiatief
  // de standaardlijst ook als die later verandert.
  const opslaan = () =>
    settingsMutation.mutate({ id: initiatief.id, data: { dod_items: gelijkAanStandaard ? [] : schoon } });
  const naarStandaard = () => settingsMutation.mutate({ id: initiatief.id, data: { dod_items: [] } });

  return (
    <nldd-container gap="12">
      <nldd-text size="sm" color="secondary">
        <p>
          Waar een onderzoeksvraag aan moet voldoen voordat hij af is. Bij het afronden loopt het team
          deze lijst na. Geldt voor alle casussen van dit initiatief.
        </p>
      </nldd-text>
      {volgtStandaard && (
        <nldd-text size="sm" color="secondary">
          <p>
            Dit is de standaardlijst van Bouwmeester. Pas hem aan en sla op, dan wordt het de lijst van
            dit initiatief.
          </p>
        </nldd-text>
      )}
      <EisenLijst
        items={items}
        onChange={setItems}
        naam="Eis"
        placeholder="Nieuwe eis, bijvoorbeeld: demo gegeven aan het team"
        leeg="Geen eisen. Voeg er hieronder een toe."
        nieuwLabel="Nieuwe eis"
      />
      <nldd-container layout="row" gap="8" horizontal-alignment="right">
        {!volgtStandaard && (
          <NlddButton variant="neutral-transparent" size="sm" onClick={naarStandaard} disabled={settingsMutation.isPending} text="Terug naar de standaardlijst" />
        )}
        <NlddButton variant="secondary" size="sm" disabled={!dirty} onClick={() => setItems(geldend)} text="Herstel" />
        <NlddButton size="sm" onClick={opslaan} loading={settingsMutation.isPending} disabled={!dirty} text="Bewaar" />
      </nldd-container>
    </nldd-container>
  );
}
