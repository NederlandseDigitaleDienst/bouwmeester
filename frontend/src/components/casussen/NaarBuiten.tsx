import { useState } from 'react';

import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { Input } from '@/components/common/Input';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { NlddButton } from '@/components/nldd/NlddButton';
import { usePublishIssue, useUnpublishIssue } from '@/hooks/useIssues';
import { IssueStatus, type VraagVoorBuiten } from '@/types';
import { heeftVerwijzing, VERWIJZING_MELDING } from '@/utils/publiekeTekst';
import { richTextToPlain } from '@/utils/richtext';
import { useFormCheck } from '@/hooks/useFormCheck';
import { formatDateShort } from '@/utils/dates';

/**
 * Een afgeronde onderzoeksvraag naar buiten brengen, in het paneel van de
 * vraag. De casus gaat nooit naar buiten: alleen de vraag en het antwoord
 * die je hier schrijft, op de publieke pagina en in de mailbrief van een
 * update. Vrijgeven is een bewuste stap met een eigen knop.
 *
 * Vrijgeven, de tekst wijzigen en intrekken staan er alleen voor wie mag
 * vrijgeven: een bijdrager of eigenaar van het initiatief, zoals de backend
 * het controleert (`require_can_publish_issue`). Een ander ziet wat er
 * buiten staat, zonder knoppen.
 *
 * Een open vraag krijgt alleen een korte uitleg; heropenen trekt een
 * vrijgegeven vraag vanzelf in (de backend doet dat), de tekst blijft dan
 * bewaard.
 */
export function NaarBuiten({ issue, kanVrijgeven }: { issue: VraagVoorBuiten; kanVrijgeven: boolean }) {
  if (!issue.is_onderzoeksvraag) return null;
  if (issue.status !== IssueStatus.DONE) {
    return (
      <DetailSection title={TITEL}>
        <nldd-text size="sm" color="secondary">
          <p>Die schrijf je zodra de vraag is afgerond. Hij gaat pas naar buiten als iemand hem vrijgeeft.</p>
        </nldd-text>
      </DetailSection>
    );
  }
  return kanVrijgeven ? <Formulier issue={issue} /> : <AlleenLezen issue={issue} />;
}

const TITEL = 'Antwoord, externe versie';

function Stand({ issue }: { issue: VraagVoorBuiten }) {
  return issue.published_at ? (
    <Badge color="groen">{`Vrijgegeven op ${formatDateShort(issue.published_at)}`}</Badge>
  ) : (
    <Badge color="coolgray">Binnen</Badge>
  );
}

/** Voor wie niet mag vrijgeven: wat er buiten staat, zonder knoppen. */
function AlleenLezen({ issue }: { issue: VraagVoorBuiten }) {
  return (
    <DetailSection title={TITEL} action={<Stand issue={issue} />}>
      {issue.published_at && (
        <nldd-container gap="4">
          <nldd-text size="sm" weight="medium">
            <p>{issue.public_title ?? ''}</p>
          </nldd-text>
          <RichTextDisplay content={issue.public_answer} />
        </nldd-container>
      )}
      <nldd-text size="sm" color="secondary">
        <p>Vrijgeven voor buiten kan een bijdrager of eigenaar van het initiatief.</p>
      </nldd-text>
    </DetailSection>
  );
}

function Formulier({ issue }: { issue: VraagVoorBuiten }) {
  const publish = usePublishIssue();
  const unpublish = useUnpublishIssue();
  const opgeslagen = {
    vraag: issue.public_title ?? '',
    antwoord: issue.public_answer ?? '',
  };
  const [concept, setConcept] = useState(opgeslagen);
  const vrijgegeven = !!issue.published_at;
  const gewijzigd = concept.vraag.trim() !== opgeslagen.vraag.trim() || concept.antwoord.trim() !== opgeslagen.antwoord.trim();
  const verwijzing = heeftVerwijzing(concept.vraag, concept.antwoord);
  const { errors, check } = useFormCheck({
    vraag: !concept.vraag.trim() && 'De vraag voor buiten moet ingevuld zijn.',
    antwoord: !richTextToPlain(concept.antwoord).trim() && 'Het korte antwoord moet ingevuld zijn.',
    // De melding zelf staat er al zodra de verwijzing getypt is.
    verwijzing: verwijzing && VERWIJZING_MELDING,
  });

  const geefVrij = async () => {
    if (!check()) return;
    try {
      await publish.mutateAsync({
        plek: issue,
        issueId: issue.id,
        data: {
          public_title: concept.vraag.trim(),
          public_answer: concept.antwoord,
        },
      });
    } catch {
      // de melding is al getoond; de tekst blijft staan
    }
  };

  return (
    <DetailSection title={TITEL} action={<Stand issue={issue} />}>
      <nldd-text size="sm" color="secondary">
        <p>
          Alleen deze vraag en dit antwoord gaan naar buiten: in de updates, de mailbrief en op de publieke pagina. De
          casus, de titel, de toelichting en de interne versie blijven binnen. Schrijf voor iemand die de casus niet
          kent, zonder namen of interne details.
        </p>
      </nldd-text>
      <Input
        label="Vraag voor buiten"
        required
        value={concept.vraag}
        maxLength={1000}
        onChange={(e) => setConcept({ ...concept, vraag: e.target.value })}
        error={errors.vraag}
      />
      <RichTextFormField
        hideOptional
        label="Kort antwoord"
        value={concept.antwoord}
        onChange={(antwoord) => setConcept({ ...concept, antwoord })}
        error={errors.antwoord}
        rows={3}
        placeholder="Wat is het antwoord, in twee of drie zinnen?"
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
            onClick={() => unpublish.mutate({ plek: issue, issueId: issue.id })}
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
          <NlddButton size="sm" loading={publish.isPending} onClick={geefVrij} text="Vrijgeven" />
        )}
      </nldd-container>
    </DetailSection>
  );
}
