import type { ReactNode } from 'react';
import { EmptyState } from './EmptyState';

/**
 * Een lijst zonder rijen: is er nog niets, of past niets bij de filters? Dat
 * zijn twee verschillende dingen, en overal staat het er hetzelfde.
 */
export function LijstLeeg({ wat, gefilterd, uitleg, icon, action }: {
  /** Meervoud, klein: "taken". */
  wat: string;
  gefilterd: boolean;
  /** Hoe er een komt, als er nog geen is. */
  uitleg?: string;
  icon?: string;
  action?: ReactNode;
}) {
  return gefilterd ? (
    <EmptyState icon="search" title={`Geen ${wat} gevonden`} description="Pas je zoekopdracht of filters aan." />
  ) : (
    <EmptyState icon={icon} title={`Nog geen ${wat}`} description={uitleg} action={action} />
  );
}
