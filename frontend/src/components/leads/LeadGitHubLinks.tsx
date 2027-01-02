import { useState } from 'react';
import { RowActions } from '@/components/nldd/RowActions';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { Input } from '@/components/common/Input';
import { DetailSection } from '@/components/common/DetailSection';
import { ApiError } from '@/api/client';
import {
  useAddLeadGitHubLink,
  useUpdateLeadGitHubLink,
  useDeleteLeadGitHubLink,
} from '@/hooks/useLeads';
import type { LeadGitHubLink, GitHubLinkType } from '@/types';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';

interface Props {
  leadId: string;
  links: LeadGitHubLink[];
  /** Het venster om er een te koppelen, geopend via Toevoegen. */
  koppelen: boolean;
  onKoppelenKlaar: () => void;
}

/** nldd-icon names. `repo` has no dedicated glyph in the closed set, so it
 *  falls back to the nearest honest neighbour (a code/terminal icon). */
const TYPE_ICONS: Record<GitHubLinkType, string> = {
  branch: 'git-branch',
  pull_request: 'git-pull-request',
  issue: 'circle',
  repo: 'terminal',
  workflow_run: 'media-play',
  other: 'external-link',
};

const TYPE_LABELS: Record<GitHubLinkType, string> = {
  branch: 'branch',
  pull_request: 'PR',
  issue: 'issue',
  repo: 'repo',
  workflow_run: 'run',
  other: 'link',
};

function shortRef(link: LeadGitHubLink): string {
  if (link.link_type === 'pull_request' || link.link_type === 'issue') {
    return `#${link.ref ?? '?'}`;
  }
  if (link.link_type === 'workflow_run') {
    return `run ${link.ref ?? '?'}`;
  }
  if (link.link_type === 'branch') {
    return link.ref ?? '?';
  }
  return '';
}

export function LeadGitHubLinks({ leadId, links, koppelen, onKoppelenKlaar }: Props) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const addLink = useAddLeadGitHubLink();
  const updateLink = useUpdateLeadGitHubLink();
  const deleteLink = useDeleteLeadGitHubLink();

  const sluit = () => {
    setUrl('');
    setTitle('');
    setError(null);
    onKoppelenKlaar();
  };

  const submit = async () => {
    setError(null);
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Een adres van GitHub moet ingevuld zijn.');
      return;
    }
    try {
      await addLink.mutateAsync({
        leadId,
        url: trimmed,
        title: title.trim() || null,
      });
      sluit();
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        setError('Geen geldige GitHub-URL.');
      } else if (e instanceof ApiError && e.status === 409) {
        setError('Deze link is al gekoppeld.');
      } else if (e instanceof Error) {
        setError(e.message);
      } else {
        setError('Link toevoegen is niet gelukt.');
      }
    }
  };

  const startEdit = (link: LeadGitHubLink) => {
    setEditingId(link.id);
    setEditingTitle(link.title ?? '');
  };

  const saveEdit = async (link: LeadGitHubLink) => {
    await updateLink.mutateAsync({
      leadId,
      linkId: link.id,
      title: editingTitle.trim() || null,
    });
    setEditingId(null);
  };

  return (
    <>
      {links.length > 0 && (
        <DetailSection title="GitHub-werk" count={links.length}>
          <nldd-list appearance="simple" dividers="never" accessible-label="GitHub-werk">
            {links.map((link) => (
              <GitHubLinkRow
                key={link.id}
                link={link}
                editing={editingId === link.id}
                editingTitle={editingTitle}
                onEditingTitleChange={setEditingTitle}
                onStartEdit={() => startEdit(link)}
                onCancelEdit={() => setEditingId(null)}
                onSaveEdit={() => saveEdit(link)}
                onDelete={() => deleteLink.mutate({ leadId, linkId: link.id })}
              />
            ))}
          </nldd-list>
        </DetailSection>
      )}
      <Modal
        open={koppelen}
        onClose={sluit}
        form
        dismissText="Annuleer"
        title="GitHub-werk koppelen"
        footer={<FormModalFooter onSubmit={() => void submit()} submitLabel="Koppel" isLoading={addLink.isPending} />}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <nldd-container gap="16">
            <Input
              label="Adres"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/eigenaar/repo/pull/123"
              helperText="Van een branch, pull request of issue."
              error={error ?? undefined}
            />
            <Input label="Titel" value={title} onChange={(e) => setTitle(e.target.value)} />
          </nldd-container>
        </form>
      </Modal>
    </>
  );
}

interface GitHubLinkRowProps {
  link: LeadGitHubLink;
  editing: boolean;
  editingTitle: string;
  onEditingTitleChange: (value: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onDelete: () => void;
}

function GitHubLinkRow({
  link,
  editing,
  editingTitle,
  onEditingTitleChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
}: GitHubLinkRowProps) {
  const ref = shortRef(link);
  const display =
    link.title ?? (ref ? `${link.owner}/${link.repo} ${ref}` : `${link.owner}/${link.repo}`);

  if (editing) {
    return (
      <nldd-list-item>
        <nldd-icon-cell icon={TYPE_ICONS[link.link_type]} size="16" />
        <nldd-spacer-cell size="8" />
        <nldd-cell width="full">
          <Input
            type="text"
            value={editingTitle}
            onChange={(e) => onEditingTitleChange(e.target.value)}
            autoFocus
          />
        </nldd-cell>
        <NlddIconButton icon="check-mark" accessibleLabel="Bewaar" variant="neutral-transparent" size="sm" onClick={onSaveEdit} />
        <NlddIconButton icon="close" accessibleLabel="Annuleer" variant="neutral-transparent" size="sm" onClick={onCancelEdit} />
      </nldd-list-item>
    );
  }

  return (
    <nldd-list-item>
      <nldd-icon-cell icon={TYPE_ICONS[link.link_type]} size="16" />
      <nldd-list-item-segment href={link.url} target="_blank" rel="noreferrer" width="full" accessible-label={display}>
        {display}
      </nldd-list-item-segment>
      <nldd-cell>
        <nldd-tag text={TYPE_LABELS[link.link_type]} color="neutral" size="sm" />
      </nldd-cell>
      <RowActions
        rowName={display}
        actions={[
          { text: 'Titel bewerken', icon: 'pencil', onSelect: onStartEdit },
          { text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: onDelete },
        ]}
      />
    </nldd-list-item>
  );
}
