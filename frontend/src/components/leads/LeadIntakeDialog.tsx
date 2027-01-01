import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { Modal } from '@/components/common/Modal';
import { Input } from '@/components/common/Input';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { useCreateLead, useParseLeadIntake, useCheckDuplicates } from '@/hooks/useLeads';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/queryKeys';
import { todayISO } from '@/utils/dates';
import { findPersonByContact } from '@/utils/personOptions';
import { addTagToLead as addTagToLeadApi, uploadLeadAttachment as uploadLeadAttachmentApi, addLeadContact as addLeadContactApi } from '@/api/leads';
import { useTags } from '@/hooks/useTags';
import { isEmailFile, parseEmailFile, emailToRawText } from '@/utils/emailParser';
import type { ParsedEmail } from '@/utils/emailParser';
import { useToast } from '@/contexts/ToastContext';
import { usePeople } from '@/hooks/usePeople';
import { useCreateContactPerson } from '@/hooks/useNewContactPerson';
import { NewContactPersonFields } from '@/components/leads/NewContactPersonFields';
import {
  emptyContactPersonFields,
  type ContactPersonFieldsState,
} from '@/components/leads/contactPersonFields';
import { useInitiatieven, useCreateInitiatief } from '@/hooks/useInitiatieven';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { INITIATIEF_COLORS, formatFunctie } from '@/types';
import { LeadStage } from '@/types';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import type { LeadParseResult } from '@/types';
import { buildPersonOptions } from '@/utils/personOptions';
import { leadColumnTagColor } from './stageColors';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';

interface LeadIntakeDialogProps {
  open: boolean;
  onClose: () => void;
  defaultInitiatiefId?: string;
  sharedParseResult?: LeadParseResult;
  sharedFiles?: File[];
  sharedText?: string;
  initialFiles?: File[];
}

type Step = 'input' | 'parsing' | 'confirm';

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB, matches backend limit

const MAX_RAW_TEXT = 50_000; // matches backend limit, a long thread goes over it

interface ContactEntry {
  personId: string;
  /** Velden voor wanneer er een nieuwe persoon wordt aangemaakt (personId leeg). */
  fields: ContactPersonFieldsState;
  rol: string;
}

const emptyContact = (): ContactEntry => ({
  personId: '',
  fields: emptyContactPersonFields(),
  rol: 'contactpersoon',
});

export function LeadIntakeDialog({ open, onClose, defaultInitiatiefId, sharedParseResult, sharedFiles, sharedText, initialFiles }: LeadIntakeDialogProps) {
  const [step, setStep] = useState<Step>('input');
  const [rawText, setRawText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [initiatiefId, setInitiatiefId] = useState('');
  const [parseResult, setParseResult] = useState<LeadParseResult | null>(null);
  const [parsedEmail, setParsedEmail] = useState<ParsedEmail | null>(null);
  const [emailParsing, setEmailParsing] = useState(false);
  const emailParsingRef = useRef(false);

  // Editable fields after parse
  const [title, setTitle] = useState('');
  const [organization, setOrganization] = useState('');
  const [description, setDescription] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [stage, setStage] = useState<string>('inbox');
  const [contacts, setContacts] = useState<ContactEntry[]>([emptyContact()]);
  const updateContact = useCallback((index: number, updates: Partial<ContactEntry>) => {
    setContacts(prev => prev.map((c, i) => i === index ? { ...c, ...updates } : c));
  }, []);
  // Gedeelde lijst zodat een nieuw-toegevoegde expertise zichtbaar is in
  // alle openstaande contact-rijen voordat de server-cache ververst.
  const [extraExpertiseValues, setExtraExpertiseValues] = useState<string[]>([]);
  const addExtraExpertise = useCallback((value: string) => {
    setExtraExpertiseValues((prev) => (prev.includes(value) ? prev : [...prev, value]));
  }, []);
  // The contact as the input named them, until matched against our people.
  const [foundContact, setFoundContact] = useState<{ naam: string; email: string } | null>(null);
  const [nextAction, setNextAction] = useState('');
  const [nextActionDate, setNextActionDate] = useState('');
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [broughtById, setBroughtById] = useState<string>('');
  const [leadDate, setLeadDate] = useState(() => todayISO());
  const { data: initiatieven } = useInitiatieven();
  const casussenAan = !!initiatieven?.find((i) => i.id === initiatiefId)?.casussen_enabled;
  const { columns: stageColumns } = useLeadColumns(initiatiefId || undefined);
  const sortedStageColumns = useMemo(
    () =>
      stageColumns
        // Done volgt uit de casus; een nieuwe lead begint daar niet.
        .filter((c) => c.slug !== LeadStage.DONE || !casussenAan)
        .sort((a, b) => a.sort_order - b.sort_order),
    [stageColumns, casussenAan],
  );
  const stageColumnsBySlug = useMemo(() => {
    const map = new Map<string, (typeof sortedStageColumns)[number]>();
    for (const c of sortedStageColumns) map.set(c.slug, c);
    return map;
  }, [sortedStageColumns]);
  // Wanneer het initiatief verandert kan de geselecteerde stage niet langer
  // bestaan in de kolommen van dat initiatief. Val terug op de eerste kolom.
  useEffect(() => {
    if (sortedStageColumns.length === 0) return;
    if (!stageColumnsBySlug.has(stage)) {
      setStage(sortedStageColumns[0].slug);
    }
  }, [sortedStageColumns, stageColumnsBySlug, stage]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const rawTextFieldRef = useRef<HTMLElement>(null);
  useNlddEvent(rawTextFieldRef, 'input', useCallback((e: Event) => setRawText(eventValue(e)), []));
  const createLead = useCreateLead();
  const parseLead = useParseLeadIntake();
  const { showError } = useToast();
  const { currentPerson } = useCurrentPerson();
  const createInitiatiefMutation = useCreateInitiatief();
  const createContact = useCreateContactPerson();
  const { data: people } = usePeople();
  const { data: allTags } = useTags();
  // Deduplicated: the menu keys its items by name, the value the API takes.
  const tagNames = useMemo(() => [...new Set((allTags ?? []).map((t) => t.name))], [allTags]);
  const { openLeadDetail } = useLeadDetail();
  const { data: duplicates } = useCheckDuplicates(title, organization || undefined);

  // Assignee options: current person first (with "(mij)")
  const assigneeOptions = useMemo(
    () => buildPersonOptions(people ?? [], currentPerson, (p) => ({
      value: p.id,
      label: p.naam,
      description: formatFunctie(p.functie),
    })),
    [people, currentPerson],
  );

  // Contact options: plain alphabetical, no "mij" at top
  const contactOptions = useMemo(
    () => (people ?? [])
      .filter((p) => p.is_active)
      .sort((a, b) => a.naam.localeCompare(b.naam))
      .map((p) => ({
        value: p.id,
        label: p.naam,
        description: formatFunctie(p.functie),
      })),
    [people],
  );

  // Auto-select initiative: prefer defaultInitiatiefId, then single-option auto-select
  useEffect(() => {
    if (initiatiefId) return;
    if (defaultInitiatiefId) {
      setInitiatiefId(defaultInitiatiefId);
    } else if (initiatieven?.length === 1) {
      setInitiatiefId(initiatieven[0].id);
    }
  }, [initiatieven, initiatiefId, defaultInitiatiefId]);

  // Default broughtById and leadDate when dialog opens
  useEffect(() => {
    if (open) {
      if (!broughtById && currentPerson) {
        setBroughtById(currentPerson.id);
      }
      if (!leadDate) {
        setLeadDate(todayISO());
      }
    }
  }, [open, broughtById, currentPerson, leadDate]);

  // Apply a parse result to the form fields
  const applyParseResult = useCallback((result: LeadParseResult) => {
    setParseResult(result);
    setTitle(result.title ?? '');
    setOrganization(result.organization ?? '');
    setDescription(result.description ?? '');
    setSelectedTags(result.suggested_tags ?? []);
    setContacts([{
      personId: '',
      fields: {
        ...emptyContactPersonFields(),
        naam: result.contact_name ?? '',
        email: result.contact_email ?? '',
        phone: result.contact_phone ?? '',
      },
      rol: 'contactpersoon',
    }]);
    setFoundContact({ naam: result.contact_name ?? '', email: result.contact_email ?? '' });
    const today = todayISO();
    const parsedDate = result.original_date && /^\d{4}-\d{2}-\d{2}$/.test(result.original_date)
      ? result.original_date
      : today;
    setLeadDate(parsedDate);
    if (result.addressed_to && people) {
      const addr = result.addressed_to.toLowerCase();
      if (currentPerson && currentPerson.naam.toLowerCase().includes(addr)) {
        setBroughtById(currentPerson.id);
      } else {
        const match = people.find(p => p.naam.toLowerCase().startsWith(addr));
        if (match) setBroughtById(match.id);
      }
    }
  }, [people, currentPerson]);

  // Apply shared parse result (from share target) — skip input step
  useEffect(() => {
    if (open && sharedParseResult && step === 'input') {
      applyParseResult(sharedParseResult);
      if (sharedFiles) setFiles(sharedFiles);
      if (sharedText) setRawText(sharedText);
      setStep('confirm');
    }
  }, [open, sharedParseResult]); // eslint-disable-line react-hooks/exhaustive-deps

  // Shared helper: validate file sizes and split email vs regular files.
  // Only the first email file is parsed; additional emails are treated as regular files.
  const processEmailAndFiles = useCallback((incoming: File[], replace: boolean) => {
    if (emailParsingRef.current) return; // guard against concurrent email parses

    const emailFile = incoming.find(isEmailFile);
    const rest = incoming.filter(f => f !== emailFile);

    // Size-check all non-email files (email file itself may be large, but we parse it client-side)
    const valid: File[] = [];
    const rejected: string[] = [];
    for (const f of rest) {
      if (f.size > MAX_FILE_SIZE) rejected.push(f.name);
      else valid.push(f);
    }
    if (rejected.length > 0) {
      showError(`Bestanden te groot (max 20 MB): ${rejected.join(', ')}`);
    }

    if (emailFile) {
      emailParsingRef.current = true;
      setEmailParsing(true);
      parseEmailFile(emailFile)
        .then((email) => {
          setParsedEmail(email);
          setRawText(emailToRawText(email));
          // Size-check extracted attachments too
          const validAtts: File[] = [];
          const rejectedAtts: string[] = [];
          for (const att of email.attachments) {
            if (att.size > MAX_FILE_SIZE) rejectedAtts.push(att.name);
            else validAtts.push(att);
          }
          if (rejectedAtts.length > 0) {
            showError(`Bijlagen te groot (max 20 MB): ${rejectedAtts.join(', ')}`);
          }
          const combined = [...validAtts, ...valid];
          if (replace) setFiles(combined);
          else setFiles((prev) => [...prev, ...combined]);
          if (email.senderName || email.senderEmail) {
            setContacts(prev => {
              const updated = [...prev];
              updated[0] = {
                ...updated[0],
                fields: {
                  ...updated[0].fields,
                  naam: email.senderName || updated[0].fields.naam,
                  email: email.senderEmail || updated[0].fields.email,
                },
              };
              return updated;
            });
            setFoundContact({ naam: email.senderName ?? '', email: email.senderEmail ?? '' });
          }
        })
        .catch(() => {
          showError(`E-mail kon niet worden gelezen: ${emailFile.name}`);
          // Fall back to treating as regular files
          if (replace) setFiles([emailFile, ...valid]);
          else setFiles((prev) => [...prev, emailFile, ...valid]);
        })
        .finally(() => {
          emailParsingRef.current = false;
          setEmailParsing(false);
        });
    } else if (valid.length > 0) {
      if (replace) setFiles(valid);
      else setFiles((prev) => [...prev, ...valid]);
    }
  }, [showError]);

  // Pre-fill files from global drop (stay on input step so user can add text / click parse)
  const prevInitialFilesRef = useRef<File[] | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      prevInitialFilesRef.current = undefined;
      return;
    }
    if (initialFiles && initialFiles.length > 0 && initialFiles !== prevInitialFilesRef.current && !sharedParseResult && step === 'input') {
      prevInitialFilesRef.current = initialFiles;
      processEmailAndFiles(initialFiles, true);
    }
  }, [open, initialFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  // A sender or contact read from the input: pick them if we know them. Only
  // then, never on a name someone types: "Nieuw contact" would turn into the
  // first person whose name looks like it.
  useEffect(() => {
    if (!foundContact || !people) return;
    const match = findPersonByContact(people, foundContact);
    if (match) updateContact(0, { personId: match.id });
    setFoundContact(null);
  }, [foundContact, people, updateContact]);

  const reset = useCallback(() => {
    setStep('input');
    setRawText('');
    setFiles([]);
    setParseResult(null);
    setParsedEmail(null);
    emailParsingRef.current = false;
    setEmailParsing(false);
    setTitle('');
    setOrganization('');
    setDescription('');
    setSelectedTags([]);
    setStage('inbox');
    setContacts([emptyContact()]);
    setFoundContact(null);
    setExtraExpertiseValues([]);
    setAssigneeId('');
    setNextAction('');
    setNextActionDate('');
    setBroughtById(currentPerson?.id ?? '');
    setLeadDate(todayISO());
    setInitiatiefId('');
  }, [currentPerson]);

  const handleClose = () => {
    reset();
    onClose();
  };

  const addFiles = useCallback((newFiles: File[]) => {
    processEmailAndFiles(newFiles, false);
  }, [processEmailAndFiles]);

  const handlePaste = (e: React.ClipboardEvent) => {
    // Text from Word or Excel brings a picture of itself along.
    if (e.clipboardData.getData('text/plain').trim()) return;
    const items = e.clipboardData.items;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          pastedFiles.push(file);
        }
      }
    }
    if (pastedFiles.length > 0) {
      e.stopPropagation();
      addFiles(pastedFiles);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    addFiles(Array.from(e.dataTransfer.files));
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const initiatiefMissing = !initiatiefId && 'Er moet een initiatief gekozen zijn.';
  const parseCheck = useFormCheck(
    {
      initiatief: initiatiefMissing,
      input: !rawText.trim() && files.length === 0 && 'Er moet tekst of een bestand zijn om te analyseren.',
    },
    open && step === 'input',
  );
  const skipCheck = useFormCheck({ initiatief: initiatiefMissing }, open && step === 'input');
  const submitCheck = useFormCheck(
    { initiatief: initiatiefMissing, title: !title.trim() && 'Een titel moet ingevuld zijn.' },
    open && step === 'confirm',
  );

  const handleParse = async () => {
    if (!parseCheck.check()) return;

    setStep('parsing');
    try {
      const result = await parseLead.mutateAsync({ rawText: rawText.trim() || undefined, files: files.length > 0 ? files : undefined });
      applyParseResult(result);
      setStep('confirm');
    } catch {
      // If parsing fails, go straight to confirm with empty suggestions
      showError('Analyseren is niet gelukt. Vul de lead zelf in; je tekst en bijlagen gaan mee.');
      setTitle('');
      setOrganization('');
      setDescription(rawText.slice(0, 200));
      setSelectedTags([]);
      setStep('confirm');
    }
  };

  const handleSkipParse = () => {
    if (!skipCheck.check()) return;
    setTitle('');
    setOrganization('');
    setDescription('');
    setSelectedTags([]);
    if (!leadDate) setLeadDate(todayISO());
    setStep('confirm');
  };

  const handleSubmit = async () => {
    if (saving || !submitCheck.check()) return;

    const fullDescription = description.trim() || null;
    // The lead stands once it is made; what does not come along is named after.
    const failed: string[] = [];

    setSaving(true);
    try {
      const lead = await createLead.mutateAsync({
        title: title.trim(),
        description: fullDescription,
        organization: organization.trim() || null,
        stage,
        raw_intake_text: rawText.trim().slice(0, MAX_RAW_TEXT) || null,
        initiatief_id: initiatiefId,
        assignee_id: assigneeId || null,
        brought_by_id: broughtById || null,
        next_action: nextAction.trim() || null,
        next_action_date: nextActionDate || null,
        created_at: leadDate !== todayISO()
          ? `${leadDate}T00:00:00Z`
          : null,
      });

      // Add tags via separate endpoint
      for (const tagName of selectedTags) {
        try {
          await addTagToLeadApi(lead.id, { tag_name: tagName });
        } catch {
          failed.push(`tag ${tagName}`);
        }
      }

      // Upload attached files
      for (const file of files) {
        try {
          await uploadLeadAttachmentApi(lead.id, file);
        } catch {
          failed.push(`bijlage ${file.name}`);
        }
      }

      // Add contact persons as LeadContacts
      for (const contact of contacts) {
        if (contact.personId) {
          try {
            await addLeadContactApi(lead.id, contact.personId, contact.rol);
          } catch {
            failed.push(`contactpersoon ${contact.fields.naam}`.trim());
          }
        } else if (contact.fields.naam.trim()) {
          try {
            let personId: string | null = null;
            // Try to match an existing person by email first to avoid duplicates.
            const email = contact.fields.email.trim();
            if (email && people) {
              const byEmail = people.find(
                (p) => p.email?.toLowerCase() === email.toLowerCase(),
              );
              if (byEmail) personId = byEmail.id;
            }
            if (!personId) {
              const result = await createContact.create({
                naam: contact.fields.naam,
                email: contact.fields.email,
                phone: contact.fields.phone,
                functie: contact.fields.functie,
                expertise: contact.fields.expertise,
                organisatieEenheidId:
                  contact.fields.organisatieEenheidId || undefined,
                samenwerkingsverbandIds: Array.from(
                  contact.fields.samenwerkingsverbandIds,
                ),
              });
              personId = result?.personId ?? null;
              if (!personId) throw new Error('Persoon niet aangemaakt');
            }
            await addLeadContactApi(lead.id, personId, contact.rol);
          } catch {
            failed.push(`contactpersoon ${contact.fields.naam}`);
          }
        }
      }

      // The lists were fetched when the lead was made, before the rest was on it.
      void queryClient.invalidateQueries({ queryKey: queryKeys.leads.all });
      if (failed.length > 0) showError(`De lead is aangemaakt, maar dit is niet toegevoegd: ${failed.join(', ')}`);
      handleClose();
    } catch {
      // Error is shown by useMutationWithError
    } finally {
      setSaving(false);
    }
  };

  const phone = useIsPhone();

  // What is shared from a phone skips the first step, so the choice is in the second then.
  const initiatiefField = (error: string | undefined) => (initiatieven?.length ?? 0) !== 1 && (
    <CreatableSelect
      label="Voor welk initiatief is deze lead?"
      value={initiatiefId}
      onChange={setInitiatiefId}
      options={initiatieven?.map((i) => ({
        value: i.id,
        label: i.naam,
      })) ?? []}
      placeholder="Selecteer initiatief..."
      onCreate={async (name) => {
        const kleur = INITIATIEF_COLORS[Math.floor(Math.random() * INITIATIEF_COLORS.length)];
        const result = await createInitiatiefMutation.mutateAsync({ naam: name, kleur });
        return result.id;
      }}
      createLabel="Nieuw initiatief"
      required
      error={error}
    />
  );

  return (
    <Modal
      form
      dismissText="Annuleer"
      open={open}
      onClose={handleClose}
      title="Nieuwe lead"
      size="xl"
    >
      {step === 'input' && (
        <nldd-container gap="16">
          {initiatiefField(parseCheck.errors.initiatief ?? skipCheck.errors.initiatief)}

          {emailParsing && (
            <nldd-card background="tinted">
              <nldd-container layout="row" gap="8" vertical-alignment="center" padding="8" padding-inline="12">
                <LoadingSpinner size="sm" />
                <nldd-text size="sm" color="accent"><p>E-mail wordt gelezen...</p></nldd-text>
              </nldd-container>
            </nldd-card>
          )}

          {parsedEmail && !emailParsing && (
            <nldd-card background="tinted">
              <nldd-container layout="row" gap="8" vertical-alignment="center" padding="8" padding-inline="12">
                <nldd-icon icon="envelope" size="16" color="accent" aria-hidden="true" />
                <nldd-text size="sm" color="accent">
                  <p>E-mail van {parsedEmail.senderName || parsedEmail.senderEmail}
                  {parsedEmail.subject ? `: ${parsedEmail.subject}` : ''}
                  {parsedEmail.date ? ` (${parsedEmail.date})` : ''}</p>
                </nldd-text>
              </nldd-container>
            </nldd-card>
          )}

          {/* Plakken en slepen kan op het hele vlak; tijdens het slepen kleurt het. */}
          <nldd-box
            background={dragActive ? 'accent-tinted' : 'tinted'}
            onPaste={handlePaste}
            onDragOver={(e: React.DragEvent) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <nldd-container padding="8">
            <nldd-multi-line-text-field
              ref={rawTextFieldRef}
              value={rawText}
              placeholder="Plak tekst, screenshot, of sleep een bestand of e-mail hierheen..."
              accessible-label="Ruwe invoer voor lead-analyse"
              rows={6}
              autoFocus
              width="full"
              {...(parseCheck.errors.input ? { invalid: true as const } : {})}
            />
            {parseCheck.errors.input && (
              <nldd-text size="sm" color="critical" role="alert"><p>{parseCheck.errors.input}</p></nldd-text>
            )}
            </nldd-container>
          </nldd-box>

          {files.length > 0 && (
            <nldd-container gap="2">
              {files.map((file, i) => (
                <nldd-card key={i} background="tinted">
                  <nldd-container layout="row" gap="8" vertical-alignment="center" padding="6" padding-inline="12">
                    {file.type.startsWith('image/') ? (
                      <nldd-image
                        src={URL.createObjectURL(file)}
                        alt={file.name}
                        width="32"
                        height={32}
                        object-fit="cover"
                        shape="rectangle"
                        loading="eager"
                      />
                    ) : (
                      <nldd-icon icon="file-text" size="16" aria-hidden="true" />
                    )}
                    <nldd-container grow width="0">
                      <nldd-text size="sm" color="secondary"><p>{file.name}</p></nldd-text>
                    </nldd-container>
                    <NlddIconButton
                      icon="close"
                      accessibleLabel="Bestand verwijderen"
                      variant="neutral-transparent"
                      size="sm"
                      onClick={() => removeFile(i)}
                    />
                  </nldd-container>
                </nldd-card>
              ))}
            </nldd-container>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) {
                addFiles(Array.from(e.target.files));
              }
            }}
          />

          <nldd-container gap="8" {...(phone ? {} : { layout: 'row', 'vertical-alignment': 'center' })}>
            <nldd-container {...(phone ? {} : { grow: true, width: '0' })}>
              <NlddButton
                variant={phone ? 'secondary' : 'neutral-transparent'}
                size={phone ? 'md' : 'sm'}
                width={phone ? 'full' : undefined}
                onClick={() => fileInputRef.current?.click()}
                startIcon="upload"
                text="Bestand toevoegen"
              />
            </nldd-container>
            <nldd-container {...(phone ? {} : { width: 'fit-content' })}>
              {/* A row, and on a phone a stack over the full width. */}
              <nldd-button-group orientation={phone ? 'vertical' : 'horizontal'}>
                <NlddButton
                  variant="neutral-transparent"
                  onClick={handleSkipParse}
                  text="Handmatig invullen"
                />
                <NlddButton
                  onClick={handleParse}
                  startIcon="sparkles"
                  text="Analyseren met VLAM"
                />
              </nldd-button-group>
            </nldd-container>
          </nldd-container>
        </nldd-container>
      )}

      {step === 'parsing' && (
        <nldd-container gap="12" horizontal-alignment="center" padding="48">
          <LoadingSpinner />
          <nldd-text size="sm" color="secondary" horizontal-alignment="center"><p>VLAM analyseert je invoer...</p></nldd-text>
        </nldd-container>
      )}

      {step === 'confirm' && (
        <nldd-container gap="16">
          {parseResult && (
            <nldd-card background="tinted">
              <nldd-container padding="8" padding-inline="12">
                <nldd-text size="xs" color="secondary">
                  <p>VLAM heeft de volgende velden voorgesteld. Pas aan waar nodig.</p>
                </nldd-text>
              </nldd-container>
            </nldd-card>
          )}

          {sharedParseResult && initiatiefField(submitCheck.errors.initiatief)}

          {/* Two-column layout */}
          <nldd-container layout="grid" column-count={1} md-column-count={2} gap="16">
            {/* LEFT COLUMN: Lead info */}
            <nldd-container gap="16">
              <nldd-title size="display-6">
                <h3>Lead</h3>
              </nldd-title>

              <Input
                label="Titel"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Titel van de lead"
                required
                autoFocus
                error={submitCheck.errors.title}
              />

              {duplicates && duplicates.length > 0 && (
                <nldd-banner variant="warning" size="sm" text="Vergelijkbare leads gevonden:">
                  <nldd-container gap="4">
                    {duplicates.map((d) => (
                      <DuplicateLeadLink
                        key={d.id}
                        title={d.title}
                        detail={`${d.organization ?? 'geen organisatie'} - ${stageColumnsBySlug.get(d.stage)?.name ?? d.stage}`}
                        onOpen={() => { openLeadDetail(d.id); handleClose(); }}
                      />
                    ))}
                  </nldd-container>
                </nldd-banner>
              )}

              <nldd-form-field label="Status">
                <nldd-container layout="wrap" gap="6">
                  {sortedStageColumns.map((c) => (
                    <StagePill
                      key={c.id}
                      name={c.name}
                      color={c.color}
                      active={stage === c.slug}
                      onSelect={() => setStage(c.slug)}
                    />
                  ))}
                </nldd-container>
              </nldd-form-field>

              <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="12">
                <Input
                  label="Datum"
                  type="date"
                  value={leadDate}
                  onChange={(e) => setLeadDate(e.target.value)}
                />
                <Input
                  label="Organisatie"
                  type="text"
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="Naam van de organisatie"
                  autoComplete="organization"
                />
              </nldd-container>

              <RichTextFormField
                label="Beschrijving"
                value={description}
                onChange={setDescription}
                rows={5}
                placeholder="Korte beschrijving... Gebruik @ voor personen, # voor nodes/taken"
              />

              <Input
                label="Volgende actie"
                type="text"
                value={nextAction}
                onChange={(e) => setNextAction(e.target.value)}
                placeholder="Bijvoorbeeld: terugbellen over de planning"
              />
              <Input
                label="Actiedatum"
                type="date"
                value={nextActionDate}
                onChange={(e) => setNextActionDate(e.target.value)}
              />

              <nldd-form-field label="Tags">
                <TagTokenField
                  values={selectedTags}
                  tagNames={tagNames}
                  onChange={setSelectedTags}
                />
              </nldd-form-field>
            </nldd-container>

            {/* RIGHT COLUMN: People */}
            <nldd-container gap="16">
              <nldd-title size="display-6">
                <h3>Personen</h3>
              </nldd-title>

              <CreatableSelect
                label="Binnengebracht door"
                value={broughtById}
                onChange={setBroughtById}
                options={assigneeOptions}
                placeholder="Zoek een teamlid..."
              />

              <CreatableSelect
                label="Verantwoordelijke"
                value={assigneeId}
                onChange={setAssigneeId}
                options={assigneeOptions}
                placeholder="Zoek een persoon..."
                onClear={() => setAssigneeId('')}
              />

              {contacts.map((contact, index) => (
                <nldd-container key={index} gap="16">
                  {index > 0 && (
                    <>
                      <nldd-divider />
                      <nldd-container layout="row" gap="8" vertical-alignment="center">
                        <nldd-text size="xs" weight="medium" color="secondary"><p>Extra externe contactpersoon</p></nldd-text>
                        <NlddIconButton
                          icon="close"
                          accessibleLabel="Verwijderen"
                          variant="neutral-transparent"
                          size="sm"
                          onClick={() => setContacts(prev => prev.filter((_, i) => i !== index))}
                        />
                      </nldd-container>
                    </>
                  )}

                  <CreatableSelect
                    label={index === 0 ? "Externe contactpersoon" : "Extra externe contactpersoon"}
                    value={contact.personId}
                    onChange={(val) => {
                      const person = people?.find((p) => p.id === val);
                      updateContact(index, {
                        personId: val,
                        fields: {
                          ...contact.fields,
                          naam: person?.naam ?? contact.fields.naam,
                        },
                      });
                    }}
                    options={contactOptions}
                    placeholder="Zoek of typ een naam..."
                    onCreate={async (name) => {
                      updateContact(index, {
                        personId: '',
                        fields: { ...contact.fields, naam: name },
                      });
                      return null;
                    }}
                    createLabel="Nieuw contact"
                    displayValue={
                      !contact.personId && contact.fields.naam ? contact.fields.naam : undefined
                    }
                    onClear={() => {
                      updateContact(index, emptyContact());
                    }}
                  />

                  {!contact.personId && contact.fields.naam && (
                    <NewContactPersonFields
                      state={contact.fields}
                      onChange={(next) => updateContact(index, { fields: next })}
                      hideNaam
                      extraExpertiseValues={extraExpertiseValues}
                      onAddExtraExpertise={addExtraExpertise}
                    />
                  )}
                </nldd-container>
              ))}

              {contacts.length < 2 && (
                <NlddButton
                  variant="neutral-transparent"
                  size="sm"
                  text="Extra externe contactpersoon toevoegen"
                  startIcon="plus"
                  onClick={() => setContacts(prev => [...prev, emptyContact()])}
                />
              )}
            </nldd-container>
          </nldd-container>

          {/* Files + buttons below both columns */}
          {files.length > 0 && (
            <nldd-text size="xs" color="secondary">
              <p>{files.length === 1 ? '1 bijlage wordt' : `${files.length} bijlagen worden`} meegestuurd</p>
            </nldd-text>
          )}

          <nldd-container layout="row" gap="8" horizontal-alignment="right" padding-top="16">
            <NlddButton variant="neutral-transparent" onClick={() => setStep('input')} text="Terug" />
            <NlddButton
              onClick={handleSubmit}
              loading={saving}
              text="Maak lead aan"
            />
          </nldd-container>
        </nldd-container>
      )}
    </Modal>
  );
}

interface StagePillProps {
  name: string;
  color: string;
  active: boolean;
  onSelect: () => void;
}

/**
 * A stage's color comes from the same closed set as ColumnsManager's swatch
 * picker; this is a click-to-select choice, not a status label, so it stays
 * a segment (nldd-tag has no click semantics) with an nldd-tag inside for
 * the color and text, same pattern as ColumnsManager's ToggleChip.
 */
function StagePill({ name, color, active, onSelect }: StagePillProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onSelect);

  return (
    // `current` marks which one is chosen, for the element's own ARIA. The
    // check mark is the second signal: color alone means nothing to a
    // colorblind user and nothing at all to a screen reader (WCAG 1.4.1).
    <nldd-list-item-segment ref={ref} button {...(active ? { current: true } : {})}>
      <nldd-tag
        text={name}
        color={active ? leadColumnTagColor(color) : 'neutral'}
        size="sm"
        {...(active ? { icon: 'check-mark' } : {})}
      />
    </nldd-list-item-segment>
  );
}

interface DuplicateLeadLinkProps {
  title: string;
  detail: string;
  onOpen: () => void;
}

function DuplicateLeadLink({ title, detail, onOpen }: DuplicateLeadLinkProps) {
  return (
    <nldd-container layout="row" gap="4" vertical-alignment="center">
      <NlddButton variant="neutral-transparent" size="xs" text={title} onClick={onOpen} />
      <nldd-text size="sm" color="secondary"><p>({detail})</p></nldd-text>
    </nldd-container>
  );
}

interface TagTokenFieldProps {
  /** Chosen tag names, existing or new. */
  values: string[];
  /** Every known tag name, offered in the menu. */
  tagNames: string[];
  onChange: (values: string[]) => void;
}

/**
 * The lead's tags as an `nldd-token-field`: chosen tags are dismissible tokens,
 * the menu offers every known tag (the field hides those already chosen), and
 * `allow-custom` turns typed text that matches nothing into a new tag. Tags go
 * to the API by name, so a token's value is the name itself.
 *
 * `.values` is a live property, not a reflected attribute, so it is written
 * only when it has diverged from React state (a parse result filling in
 * suggested tags, a reset), never mid-typing.
 */
function TagTokenField({ values, tagNames, onChange }: TagTokenFieldProps) {
  const ref = useRef<HTMLElement & { values?: string[] }>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const current = el.values ?? [];
    if (current.length !== values.length || !values.every((v) => current.includes(v))) {
      el.values = values;
    }
  }, [values]);

  useNlddEvent(
    ref,
    'change',
    useCallback(
      (event: Event) => {
        const next = (event as CustomEvent<{ values?: string[] }>).detail?.values ?? [];
        onChange(next.map((v) => v.trim()).filter(Boolean));
      },
      [onChange],
    ),
  );

  return (
    <nldd-token-field
      ref={ref}
      placeholder="Zoek of typ een tag..."
      allow-custom
      accessible-label="Tags"
    >
      <nldd-menu>
        {tagNames.map((name) => (
          <nldd-menu-item key={name} value={name} text={name} />
        ))}
      </nldd-menu>
    </nldd-token-field>
  );
}
