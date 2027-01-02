import { useState } from 'react';

import { Badge } from '@/components/common/Badge';
import { TekstVeld } from '@/components/common/DetailVelden';
import { Input } from '@/components/common/Input';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { NlddButton } from '@/components/nldd/NlddButton';
import { usePublishCasus, useUnpublishCasus, useUpdateCasus } from '@/hooks/useCasussen';
import type { KlaarCasus } from '@/types';
import { heeftVerwijzing, VERWIJZING_MELDING } from '@/utils/publiekeTekst';
import { richTextToPlain } from '@/utils/richtext';
import { useFormCheck } from '@/hooks/useFormCheck';
import { formatDateShort } from '@/utils/dates';

/**
 * Een afgeronde casus: de lessen (binnen) en de tekst voor buiten. De casus
 * zelf gaat nooit naar buiten; alleen de naam, het resultaat en de lessen
 * die je hier voor buiten schrijft, en pas na Vrijgeven. Haalt iemand de
 * casus uit de laatste fase, of komt er een fase achter, dan is hij niet
 * meer vrijgegeven.
 *
 * Wijzigen en vrijgeven staan er alleen voor een bijdrager of eigenaar van
 * het initiatief (`kanWijzigen`), zoals de backend het controleert. Een
 * ander ziet de lessen en wat er buiten staat, zonder velden en knoppen.
 */
export function CasusNaarBuiten({ casus, kanWijzigen }: { casus: KlaarCasus; kanWijzigen: boolean }) {
  const update = useUpdateCasus();
  const publish = usePublishCasus();
  const unpublish = useUnpublishCasus();
  const opgeslagen = {
    titel: casus.public_title ?? '',
    resultaat: casus.public_resultaat ?? '',
    lessen: casus.public_lessen ?? '',
  };
  const [concept, setConcept] = useState(opgeslagen);
  const vrijgegeven = !!casus.published_at;
  const gewijzigd =
    concept.titel.trim() !== opgeslagen.titel.trim() ||
    concept.resultaat.trim() !== opgeslagen.resultaat.trim() ||
    concept.lessen.trim() !== opgeslagen.lessen.trim();
  const verwijzing = heeftVerwijzing(concept.titel, concept.resultaat, concept.lessen);
  const { errors, check } = useFormCheck({
    titel: !concept.titel.trim() && 'Een naam voor buiten moet ingevuld zijn.',
    resultaat: !richTextToPlain(concept.resultaat).trim() && 'Er moet staan wat het opleverde.',
    // De melding zelf staat er al zodra de verwijzing getypt is.
    verwijzing: verwijzing && VERWIJZING_MELDING,
  });

  const bewaarLessen = async (lessen: string | null) => {
    try {
      await update.mutateAsync({ id: casus.id, data: { lessen } });
    } catch {
      // de melding is al getoond; de tekst blijft staan
    }
  };

  const geefVrij = async () => {
    if (!check()) return;
    try {
      await publish.mutateAsync({
        id: casus.id,
        data: {
          public_title: concept.titel.trim(),
          public_resultaat: concept.resultaat,
          public_lessen: richTextToPlain(concept.lessen).trim() ? concept.lessen : null,
        },
      });
    } catch {
      // de melding is al getoond; de tekst blijft staan
    }
  };

  if (!kanWijzigen) return <AlleenLezen casus={casus} />;

  return (
    <nldd-container gap="24">
      <TekstVeld
        label="Wat hebben we geleerd? (blijft binnen)"
        toevoegen="Lessen toevoegen (blijven binnen)"
        placeholder="Wat nemen we mee naar de volgende casus? Wat zouden we anders doen?"
        tekst={casus.lessen ?? ''}
        bezig={update.isPending}
        onOpslaan={bewaarLessen}
      />

      <nldd-container gap="8">
        <Kop casus={casus} />
        <nldd-text size="sm" color="secondary">
          <p>
            Alleen wat je hieronder schrijft gaat naar buiten, op de publieke pagina en in de mailbrief van een update. De
            casus zelf, zijn naam binnen, het team en de lessen hierboven blijven binnen. Schrijf voor iemand die de casus
            niet kent, zonder namen of interne details.
          </p>
        </nldd-text>
        <Input
          label="Naam voor buiten"
          required
          value={concept.titel}
          maxLength={500}
          onChange={(e) => setConcept({ ...concept, titel: e.target.value })}
        error={errors.titel}
        />
        <RichTextFormField
          hideOptional
          label="Wat het opleverde"
          value={concept.resultaat}
          onChange={(resultaat) => setConcept({ ...concept, resultaat })}
        error={errors.resultaat}
          rows={3}
          placeholder="Wat is er nu, dat er eerst niet was?"
        />
        <RichTextFormField
          label="Lessen voor buiten"
          value={concept.lessen}
          onChange={(lessen) => setConcept({ ...concept, lessen })}
          rows={3}
          placeholder="Welke les delen we met anderen? Laat leeg als je niets deelt."
        />
        {verwijzing && (
          <nldd-text size="xs" color="critical">
            <p>{VERWIJZING_MELDING}</p>
          </nldd-text>
        )}
        <nldd-container layout="row" gap="8" horizontal-alignment="right">
          {vrijgegeven && (
            <NlddButton
              variant="neutral-transparent"
              size="sm"
              loading={unpublish.isPending}
              onClick={() => unpublish.mutate({ id: casus.id })}
              text="Intrekken"
            />
          )}
          {vrijgegeven ? (
            gewijzigd && (
              <NlddButton
                size="sm"
                loading={publish.isPending}
                onClick={geefVrij}
                text="Bewaar tekst"
              />
            )
          ) : (
            <NlddButton
              size="sm"
              loading={publish.isPending}
              onClick={geefVrij}
              text="Vrijgeven"
            />
          )}
        </nldd-container>
      </nldd-container>
    </nldd-container>
  );
}

function Kop({ casus }: { casus: KlaarCasus }) {
  return (
    <nldd-container layout="row" gap="8" vertical-alignment="center">
      <nldd-text size="md" weight="medium">
        <p>Naar buiten</p>
      </nldd-text>
      {casus.published_at ? (
        <Badge color="groen">{`Vrijgegeven op ${formatDateShort(casus.published_at)}`}</Badge>
      ) : (
        <Badge color="coolgray">Binnen</Badge>
      )}
    </nldd-container>
  );
}

/** Voor wie niet mag vrijgeven: de lessen en wat er buiten staat, zonder knoppen. */
function AlleenLezen({ casus }: { casus: KlaarCasus }) {
  return (
    <nldd-container gap="24">
      <nldd-container gap="4">
        <nldd-text size="sm" weight="medium">
          <p>Wat hebben we geleerd? (blijft binnen)</p>
        </nldd-text>
        {casus.lessen ? (
          <RichTextDisplay content={casus.lessen} />
        ) : (
          <nldd-text size="sm" color="secondary">
            <p>Nog geen lessen vastgelegd.</p>
          </nldd-text>
        )}
      </nldd-container>
      <nldd-container gap="8">
        <Kop casus={casus} />
        {casus.published_at && (
          <nldd-container gap="4">
            <nldd-text size="sm" weight="medium">
              <p>{casus.public_title ?? ''}</p>
            </nldd-text>
            <RichTextDisplay content={casus.public_resultaat} />
            {casus.public_lessen && <RichTextDisplay content={casus.public_lessen} />}
          </nldd-container>
        )}
        <nldd-text size="sm" color="secondary">
          <p>Vrijgeven voor buiten kan een bijdrager of eigenaar van het initiatief.</p>
        </nldd-text>
      </nldd-container>
    </nldd-container>
  );
}
