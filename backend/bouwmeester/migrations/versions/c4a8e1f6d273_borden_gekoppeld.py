"""leadbord en RegelReis gekoppeld: Done, Afgewezen en wie iets stilzette

Revision ID: c4a8e1f6d273
Revises: b7d4e2a9c615
Create Date: 2026-12-28

- casus: koelkast_door, en afgewezen_sinds/_reden/_door met checks;
- lead: stilstand_door/_reden/_verwacht_terug;
- de kolommen Done en Afgewezen bij elk initiatief dat met casussen werkt;
- de leads van casussen die nu in de koelkast staan of af zijn, gaan naar de
  kolom die daarbij hoort. Van een oude koelkast is niet bekend wiens keuze
  het was: die krijgt geen label.

Terug: de leads van casussen gaan weer naar de startkolom. De twee kolommen
blijven staan, want niet te zien is of een team ze zelf al had.
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4a8e1f6d273"
down_revision: str | None = "b7d4e2a9c615"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Vastgelegd zoals ze bij deze revisie horen (schema/lead_column.py). Niet
# publiek: leads gaan er hieronder vanzelf heen en mogen niet openbaar worden.
KOLOMMEN = [
    {"slug": "done", "name": "Done", "color": "groen", "publiek": False},
    {"slug": "afgewezen", "name": "Afgewezen", "color": "critical", "publiek": False},
]
STANDAARD_LAATSTE_FASE = "besluiten"


def upgrade() -> None:
    op.add_column("casus", sa.Column("koelkast_door", sa.String(), nullable=True))
    op.add_column(
        "casus",
        sa.Column("afgewezen_sinds", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("casus", sa.Column("afgewezen_reden", sa.Text(), nullable=True))
    op.add_column("casus", sa.Column("afgewezen_door", sa.String(), nullable=True))
    op.create_check_constraint(
        "ck_casus_koelkast_door",
        "casus",
        "koelkast_door IS NULL OR (koelkast_sinds IS NOT NULL"
        " AND koelkast_door IN ('ons', 'organisatie'))",
    )
    op.create_check_constraint(
        "ck_casus_afgewezen",
        "casus",
        "(afgewezen_sinds IS NULL AND afgewezen_reden IS NULL"
        " AND afgewezen_door IS NULL)"
        " OR (afgewezen_sinds IS NOT NULL AND afgewezen_reden IS NOT NULL"
        " AND btrim(afgewezen_reden) <> '' AND afgewezen_door IS NOT NULL"
        " AND afgewezen_door IN ('ons', 'organisatie') AND koelkast_sinds IS NULL)",
    )
    op.add_column("lead", sa.Column("stilstand_door", sa.String(), nullable=True))
    op.add_column("lead", sa.Column("stilstand_reden", sa.Text(), nullable=True))
    op.add_column(
        "lead", sa.Column("stilstand_verwacht_terug", sa.Date(), nullable=True)
    )

    conn = op.get_bind()
    initiatieven = conn.execute(
        sa.text("SELECT id, casus_fases FROM initiatief WHERE casussen_enabled")
    ).all()
    for initiatief_id, fases in initiatieven:
        _kolommen_erbij(conn, initiatief_id)
        _leads_volgen(conn, initiatief_id, fases)


def _kolommen_erbij(conn, initiatief_id) -> None:
    rijen = conn.execute(
        sa.text(
            "SELECT id, slug, name FROM lead_column WHERE initiatief_id = :i"
            " ORDER BY sort_order, created_at"
        ),
        {"i": initiatief_id},
    ).all()
    volgorde = [(r.id, r.slug) for r in rijen]
    slugs = {r.slug for r in rijen}
    namen = {r.name.lower() for r in rijen}
    for kolom in KOLOMMEN:
        if kolom["slug"] in slugs or kolom["name"].lower() in namen:
            continue
        nieuw = conn.execute(
            sa.text(
                "INSERT INTO lead_column (initiatief_id, name, slug, sort_order,"
                " color, is_active_stage, is_public_visible)"
                " VALUES (:i, :name, :slug, 0, :color, false, :publiek)"
                " RETURNING id"
            ),
            {"i": initiatief_id, **kolom},
        ).scalar_one()
        plek = len(volgorde)
        if kolom["slug"] == "done":
            for n, (_, slug) in enumerate(volgorde):
                if slug == "in_the_pocket":
                    plek = n + 1
        volgorde.insert(plek, (nieuw, kolom["slug"]))
    for n, (kolom_id, _) in enumerate(volgorde):
        conn.execute(
            sa.text("UPDATE lead_column SET sort_order = :n WHERE id = :id"),
            {"n": n, "id": kolom_id},
        )


def _leads_volgen(conn, initiatief_id, fases) -> None:
    if isinstance(fases, str):
        fases = json.loads(fases)
    laatste = fases[-1]["id"] if fases else STANDAARD_LAATSTE_FASE
    # Alleen naar een kolom die er is.
    bestaat = (
        " AND EXISTS (SELECT 1 FROM lead_column k"
        " WHERE k.initiatief_id = :i AND k.slug = :slug)"
    )
    conn.execute(
        sa.text(
            "UPDATE lead SET stage = :slug, stilstand_reden = c.koelkast_reden,"
            " stilstand_verwacht_terug = c.koelkast_verwacht_terug"
            " FROM casus c WHERE c.lead_id = lead.id AND c.initiatief_id = :i"
            " AND c.koelkast_sinds IS NOT NULL" + bestaat
        ),
        {"i": initiatief_id, "slug": "koelkast"},
    )
    conn.execute(
        sa.text(
            "UPDATE lead SET stage = :slug"
            " FROM casus c WHERE c.lead_id = lead.id AND c.initiatief_id = :i"
            " AND c.koelkast_sinds IS NULL AND c.fase = :laatste" + bestaat
        ),
        {"i": initiatief_id, "slug": "done", "laatste": laatste},
    )


def downgrade() -> None:
    op.execute(
        "UPDATE lead SET stage = 'in_the_pocket' FROM casus c"
        " WHERE c.lead_id = lead.id"
        " AND lead.stage IN ('koelkast', 'done', 'afgewezen')"
        " AND EXISTS (SELECT 1 FROM lead_column k"
        " WHERE k.initiatief_id = lead.initiatief_id AND k.slug = 'in_the_pocket')"
    )
    op.drop_column("lead", "stilstand_verwacht_terug")
    op.drop_column("lead", "stilstand_reden")
    op.drop_column("lead", "stilstand_door")
    # Haalt bewust weg wat afgewezen is: het staat nergens anders.
    op.drop_constraint("ck_casus_afgewezen", "casus", type_="check")
    op.drop_constraint("ck_casus_koelkast_door", "casus", type_="check")
    op.drop_column("casus", "afgewezen_door")
    op.drop_column("casus", "afgewezen_reden")
    op.drop_column("casus", "afgewezen_sinds")
    op.drop_column("casus", "koelkast_door")
