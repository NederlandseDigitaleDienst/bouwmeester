import { isPersonOnline } from '@/utils/people';
import { fotoUrl } from '@/api/smoelenboek';
import { useZichtbareFotos } from '@/hooks/useSmoelenboek';

/** nldd-avatar only accepts spacer-aligned pixel sizes. */
type AvatarSize = '24' | '28' | '32' | '40' | '44' | '48';

interface PersonAvatarProps {
  person: { id?: string; naam: string; is_agent: boolean; last_seen_at?: string | null };
  /** A size from the spacer-aligned set nldd-avatar accepts. Defaults to '40'. */
  size?: AvatarSize;
}

/**
 * A person's avatar, with an online dot.
 *
 * The element derives initials from `name` itself and falls back to an icon
 * when there is nothing to derive (an empty name) or when `icon` is set
 * explicitly, which is what marks an agent here: 'sparkles' rather than a
 * literal robot glyph, matching the icon bridge's own choice for `Bot`. The
 * online dot is `nldd-badge`, the design system's small count/status overlay:
 * icon-only with no text or number it renders as a plain dot, and `pulse`
 * gives it a live read.
 *
 * A smoelenboek photo replaces the initials when the viewer may see it; the
 * element falls back to the initials when the image fails to load.
 */
export function PersonAvatar({ person, size = '40' }: PersonAvatarProps) {
  const online = isPersonOnline(person);
  const { data: fotos } = useZichtbareFotos(!person.is_agent);
  const versie = person.id ? fotos?.[person.id] : undefined;

  return (
    // The badge anchors to this box with absolute positioning, which is layout
    // math a component can't express — nldd-container has no relative/absolute
    // concept, so this one div stays plain CSS until the avatar has a place for
    // a badge (design-system#633).
    <div style={{ position: 'relative', flexShrink: 0, width: `${size}px`, height: `${size}px` }}>
      <nldd-avatar
        name={person.naam}
        size={size}
        {...(versie && person.id ? { src: fotoUrl(person.id, versie) } : {})}
        {...(person.is_agent ? { icon: 'sparkles', color: 'content' } : {})}
      />
      {online && (
        // Same reason: the online dot is pinned to a corner of the avatar box,
        // not laid out relative to a sibling.
        <nldd-badge
          color="success"
          icon="circle-filled-extra-small"
          pulse
          decorative
          style={{ position: 'absolute', bottom: 0, right: 0 }}
        />
      )}
    </div>
  );
}
