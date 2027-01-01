import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { Icon } from '@/components/nldd/Icon';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import type { OrganisatieEenheidTreeNode } from '@/types';
import { formatOrganisatieType } from '@/types';

interface TreeNodeProps {
  /** `children` for a row inside another row. */
  slot?: string;
  node: OrganisatieEenheidTreeNode;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Left out for someone who may not add an eenheid; the plus then goes. */
  onAdd?: (parentId: string) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
  depth?: number;
  searchTerm?: string;
  expandedByDefaultIds?: Set<string>;
}

function TreeNode({ slot, node, selectedId, onSelect, onAdd, onDropPerson, depth = 0, searchTerm = '', expandedByDefaultIds }: TreeNodeProps) {
  // Default: alles dicht. Met 1437 TOOI-rijen + 470 organogram-scrapes wordt
  // de boom anders onleesbaar. Uitzondering: nodes op het pad naar de eigen
  // organisatie van de gebruiker staan wel open — dat is je entrypoint.
  // Bij een actieve zoekterm forceren we alles open zodat treffers zichtbaar zijn.
  const isHistorisch = !!node.geldig_tot;
  const defaultExpanded = expandedByDefaultIds?.has(node.id) ?? false;
  const isSearching = searchTerm.trim().length > 0;
  const [expanded, setExpanded] = useState(defaultExpanded);
  // expandedByDefaultIds wordt asynchroon berekend (auth + tree moeten beide
  // binnen zijn). Bij elke wijziging van de set updaten we de lokale state,
  // anders blijft de boom dicht omdat useState alleen de eerste init gebruikt.
  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);
  // Bij actieve zoekterm forceren we alles open zodat treffers zichtbaar zijn
  const effectiveExpanded = isSearching ? true : expanded;
  const [dragOver, setDragOver] = useState(false);
  const hasChildren = node.children.length > 0;
  const isSelected = selectedId === node.id;

  // Manager and headcount, on the cell's supporting line. A synthetic group
  // has no people of its own, so there the count is of the units under it.
  const count =
    node.bron === 'synthetisch' ? node.children.length : (node.personen_totaal ?? node.personen_count);
  // Who is employed here and works in another eenheid: no members, so a number of their own.
  const elders = node.bron === 'synthetisch' ? 0 : (node.personen_elders ?? 0);
  const countLabel = (n: number) =>
    node.bron === 'synthetisch' ? (n === 1 ? 'onderdeel' : 'onderdelen') : n === 1 ? 'persoon' : 'personen';
  // The type leads the supporting line. It used to be a tag at the end of
  // the row, and a tag never shrinks: on a phone "Directoraat-Generaal" took
  // 149px and left the name 25px, one letter per line. On the second line it
  // wraps with the rest.
  const supportingText = [
    formatOrganisatieType(node.type),
    node.managers?.map((p) => p.naam).join(', '),
    count > 0 ? `${count} ${countLabel(count)}` : null,
    elders > 0 ? `${elders} ${elders === 1 ? 'werkt' : 'werken'} elders` : null,
    isHistorisch ? `opgeheven per ${node.geldig_tot}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // The rows nest, so an event on a child row passes its ancestors too. Each
  // row answers only for itself.
  const rowRef = useRef<HTMLElement>(null);
  const isOwnRow = (target: EventTarget | null) =>
    target instanceof Element && target.closest('nldd-list-item') === rowRef.current;

  useNlddEvent(rowRef, 'dragover', (event) => {
    const e = event as DragEvent;
    if (!onDropPerson || !isOwnRow(e.target)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    setDragOver(true);
  });
  useNlddEvent(rowRef, 'dragleave', (event) => {
    if (!isOwnRow((event as DragEvent).relatedTarget)) setDragOver(false);
  });
  useNlddEvent(rowRef, 'drop', (event) => {
    const e = event as DragEvent;
    if (!onDropPerson || !isOwnRow(e.target)) return;
    e.preventDefault();
    setDragOver(false);
    const personId = e.dataTransfer?.getData('application/person-id');
    if (personId) onDropPerson(personId, node.id);
  });
  // Workaround for design-system#417: the list does nothing on ArrowRight when
  // the children of a closed branch are not in the DOM yet.
  useNlddEvent(rowRef, 'keydown', (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== 'ArrowRight' || e.target !== rowRef.current || !hasChildren || effectiveExpanded) return;
    e.preventDefault();
    e.stopPropagation();
    setExpanded(true);
  });

  const toggleRef = useRef<HTMLElement>(null);
  const selectRef = useRef<HTMLElement>(null);
  const addRef = useRef<HTMLElement>(null);
  useNlddEvent(toggleRef, 'click', () => setExpanded(!expanded));
  useNlddEvent(selectRef, 'click', () => onSelect(node.id));
  useNlddEvent(addRef, 'click', () => onAdd?.(node.id));

  const title = node.bron === 'tooi'
    ? 'Komt uit het overheidsregister (TOOI).'
    : node.bron === 'synthetisch'
      ? 'Een groep die Bouwmeester zelf maakt. Die kun je niet wijzigen.'
      : node.bron === 'organogram_scrape'
        ? 'Komt uit het organogram op rijksoverheid.nl.'
        : undefined;

  return (
    // Closed branches are not rendered: there are about 1900 units.
    <nldd-list-item
      ref={rowRef}
      slot={slot}
      selected={orUndef(isSelected || dragOver)}
      expandable={orUndef(hasChildren)}
      expanded={orUndef(hasChildren && effectiveExpanded)}
    >
      {Array.from({ length: depth }, (_, level) => (
        <nldd-spacer-cell key={level} size="16" />
      ))}
      {hasChildren ? (
        <nldd-list-item-segment
          ref={toggleRef}
          button
          disclosure
          accessible-label={`Onderdelen van ${node.naam}`}
        >
          <nldd-icon-cell icon="chevron-right" size="16" />
        </nldd-list-item-segment>
      ) : (
        // Even breed als het pijltje, zodat de namen gelijk staan.
        <nldd-spacer-cell size="32" aria-hidden />
      )}

      <nldd-list-item-segment
        ref={selectRef}
        button
        width="full"
        accessible-label={node.naam}
        title={title}
      >
        {/* The name goes in `text`, the rest in `supporting-text`, rather
            than one line of hand-styled spans. Three reasons:

            The cell keeps its content inside its own box; a span does not.
            The old markup put `.truncate` on an inline <span>, where
            `overflow` has no effect at all, so a long ministry name grew
            past its own segment and ran underneath the type tag to its
            right. The cell wraps to a second line instead (its own
            `overflow-wrap: anywhere`, with no opt-out), which for a name
            like "ministerie van Landbouw, Visserij, Voedselzekerheid en
            Natuur" is the better answer anyway: an ellipsis there cuts off
            the part that distinguishes it.

            It also separates the name from what is only about the name. A
            manager and a headcount read as part of the title when they sit
            on the same line in the same size; on the supporting line they
            are what they are.

            And `query` lets the cell mark the search term, instead of
            leaving the user to find it in a list that is open at every
            level while a search is running. The mode has to be `match`:
            the default is `predictive`, which bolds everything the query
            did NOT match, because it is meant for an autocomplete showing
            what is left to type. In a filter that reads as the opposite of
            the truth. */}
        <nldd-text-cell
          width="full"
          color={isHistorisch ? 'secondary' : 'content'}
          text={node.afkorting ? `${node.afkorting} ${node.naam}` : node.naam}
          {...(supportingText ? { 'supporting-text': supportingText } : {})}
          {...(searchTerm.trim()
            ? { query: searchTerm.trim(), 'query-mark-mode': 'match' }
            : {})}
        />
      </nldd-list-item-segment>

      {/* Right-hand items sit directly in the row, not in a wrapper.
          An nldd-container here measured zero pixels wide and its badges
          rendered outside it, past the card's right edge: the host is
          display:block, so `width: auto` resolves against a parent that
          allotted it nothing, and the inner flex never reports an
          intrinsic width back up. The list item is itself a flex row, so
          these belong in it as their own items.

          FCC keeps its color: it marks the few rows that an import created
          rather than a person, and that is an exception worth seeing. */}
      {node.bron === 'fcc_import' && (
        <Badge color="geel" title="Gemaakt bij het ophalen van opdrachten uit FCC">
          FCC
        </Badge>
      )}

      {/* Add child button — niet voor synthetische groepen */}
      {onAdd && node.bron !== 'synthetisch' ? (
        <nldd-list-item-segment
          ref={addRef}
          button
          accessible-label="Subeenheid toevoegen"
        >
          <Icon name="plus" size="xs" />
        </nldd-list-item-segment>
      ) : (
        // Placeholder zodat synth-rijen dezelfde breedte hebben (badges blijven uitgelijnd)
        <nldd-spacer-cell size="20" aria-hidden />
      )}

      {effectiveExpanded && node.children.map((child) => (
        <TreeNode
          key={child.id}
          slot="children"
          node={child}
          selectedId={selectedId}
          onSelect={onSelect}
          onAdd={onAdd}
          onDropPerson={onDropPerson}
          depth={depth + 1}
          searchTerm={searchTerm}
          expandedByDefaultIds={expandedByDefaultIds}
        />
      ))}
    </nldd-list-item>
  );
}

interface OrganisatieTreeProps {
  tree: OrganisatieEenheidTreeNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd?: (parentId: string | null) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
  searchTerm?: string;
  /** Nodes die default open staan. Pad naar eigen organisatie inclusief
   *  ancestors. Recursief doorgegeven aan elke TreeNode. */
  expandedByDefaultIds?: Set<string>;
}

export function OrganisatieTree({ tree, selectedId, onSelect, onAdd, onDropPerson, searchTerm, expandedByDefaultIds }: OrganisatieTreeProps) {
  return (
    <nldd-list type="tree" appearance="box-base" dividers="never" accessible-label="Organisatie">
      {tree.map((node) => (
        <TreeNode
          key={node.id}
          node={node}
          selectedId={selectedId}
          onSelect={onSelect}
          onAdd={onAdd}
          onDropPerson={onDropPerson}
          searchTerm={searchTerm}
          expandedByDefaultIds={expandedByDefaultIds}
        />
      ))}
    </nldd-list>
  );
}
