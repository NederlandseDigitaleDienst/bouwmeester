/** The sections of a node, as they stand in a link: `/nodes/<id>?tab=tasks`. */
export const NODE_TABS = [
  { value: 'overview', label: 'Overzicht' },
  { value: 'connections', label: 'Verbindingen' },
  { value: 'stakeholders', label: 'Betrokkenen' },
  { value: 'tasks', label: 'Taken' },
  { value: 'activity', label: 'Activiteit' },
] as const;

export type NodeTab = (typeof NODE_TABS)[number]['value'];

export function toNodeTab(value: string | null | undefined): NodeTab {
  return NODE_TABS.find((tab) => tab.value === value)?.value ?? 'overview';
}

/** The address to share: the node itself has no page of its own, the link opens its window. */
export function nodeLink(nodeId: string, tab: NodeTab = 'overview'): string {
  return `/nodes/${nodeId}${tab === 'overview' ? '' : `?tab=${tab}`}`;
}
