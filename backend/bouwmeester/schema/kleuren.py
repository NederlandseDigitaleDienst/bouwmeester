"""The colors someone may pick for a column, a soort, a fase or an initiatief."""

# The closed set of nldd-tag color names: the semantic roles and the
# Rijkshuisstijl hues. Stored as such and passed straight to the `color` of
# nldd-tag and nldd-icon, which ignore anything else, so a hex or a CSS class
# would show as no color at all. Mirrored by hand in the frontend:
# components/leads/stageColors.ts and INITIATIEF_COLORS in types/index.ts.
NLDD_COLORS: frozenset[str] = frozenset(
    {
        # Semantic roles
        "neutral",
        "accent",
        "success",
        "warning",
        "critical",
        # Rijkshuisstijl
        "lintblauw",
        "donkerblauw",
        "hemelblauw",
        "lichtblauw",
        "paars",
        "violet",
        "robijnrood",
        "roze",
        "rood",
        "oranje",
        "donkergeel",
        "geel",
        "donkerbruin",
        "bruin",
        "donkergroen",
        "groen",
        "mosgroen",
        "mintgroen",
    }
)


def check_kleur(kleur: str | None) -> str | None:
    """For ``field_validator``."""
    if kleur is not None and kleur not in NLDD_COLORS:
        allowed = ", ".join(sorted(NLDD_COLORS))
        raise ValueError(f"kleur moet een van deze zijn: {allowed}")
    return kleur
