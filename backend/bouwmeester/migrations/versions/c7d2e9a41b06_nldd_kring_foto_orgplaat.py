"""NLDD-kring, foto met toestemming, Mattermost-lidmaatschap en orgplaat

Revision ID: c7d2e9a41b06
Revises: 48e3ad641f05
Create Date: 2026-12-09 12:00:00.000000

Adds the circle (kring) that decides who sees each other's photo, the
person's own photo with the consent it was given under, the person's choice
to be shown by role on org plates, the Mattermost team and channels that go
with an eenheid or samenwerkingsverband, and the org plate (layout only).

Two system roles carry the plate permissions, granted per person like the
invite list they replace: ``orgplaat_lezer`` (orgplaat:read) and
``orgplaat_bewerker`` (orgplaat:read + orgplaat:edit). super_admin gets both
permissions.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c7d2e9a41b06"
down_revision: str | None = "48e3ad641f05"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_PERMISSIONS = [("orgplaat:read", "orgplaat"), ("orgplaat:edit", "orgplaat")]
_ROLES = [
    (
        "orgplaat_lezer",
        "Orgplaat lezen",
        "Mag de orgplaten zien.",
        10,
        ["orgplaat:read"],
    ),
    (
        "orgplaat_bewerker",
        "Orgplaat bewerken",
        "Mag de orgplaten zien en bijwerken.",
        12,
        ["orgplaat:read", "orgplaat:edit"],
    ),
]


_OLD_SYSTEM_ROLES = "'super_admin', 'platform_admin'"
_NEW_SYSTEM_ROLES = (
    "'super_admin', 'platform_admin', 'orgplaat_lezer', 'orgplaat_bewerker'"
)


def _scope_check(roles: str) -> str:
    return (
        f"(role_id IN ({roles}) AND organisatie_eenheid_id IS NULL)"
        f" OR (role_id NOT IN ({roles}) AND organisatie_eenheid_id IS NOT NULL)"
    )


def upgrade() -> None:
    op.create_table(
        "kring",
        sa.Column(
            "id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("naam", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_table(
        "kring_eenheid",
        sa.Column(
            "id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("kring_id", sa.UUID(), nullable=False),
        sa.Column("organisatie_eenheid_id", sa.UUID(), nullable=False),
        sa.Column(
            "met_subeenheden",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["kring_id"], ["kring.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["organisatie_eenheid_id"], ["organisatie_eenheid.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "kring_id", "organisatie_eenheid_id", name="uq_kring_eenheid"
        ),
    )
    op.create_index(
        "ix_kring_eenheid_kring_id", "kring_eenheid", ["kring_id"], unique=False
    )
    op.create_index(
        "ix_kring_eenheid_organisatie_eenheid_id",
        "kring_eenheid",
        ["organisatie_eenheid_id"],
        unique=False,
    )
    op.create_table(
        "kring_samenwerkingsverband",
        sa.Column(
            "id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("kring_id", sa.UUID(), nullable=False),
        sa.Column("samenwerkingsverband_id", sa.UUID(), nullable=False),
        sa.ForeignKeyConstraint(["kring_id"], ["kring.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["samenwerkingsverband_id"],
            ["samenwerkingsverband.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "kring_id",
            "samenwerkingsverband_id",
            name="uq_kring_samenwerkingsverband",
        ),
    )
    op.create_index(
        "ix_kring_samenwerkingsverband_kring_id",
        "kring_samenwerkingsverband",
        ["kring_id"],
        unique=False,
    )
    op.create_index(
        "ix_kring_samenwerkingsverband_samenwerkingsverband_id",
        "kring_samenwerkingsverband",
        ["samenwerkingsverband_id"],
        unique=False,
    )
    op.create_table(
        "person_foto",
        sa.Column("person_id", sa.UUID(), nullable=False),
        sa.Column("blob_key", sa.String(), nullable=False),
        sa.Column(
            "uploaded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "toestemming_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("toestemming_tekst", sa.Text(), nullable=False),
        sa.Column("toestemming_versie", sa.String(), nullable=False),
        sa.Column(
            "kring_ids",
            sa.JSON(),
            nullable=False,
            comment="Circles named in the consent; only they may see the photo",
        ),
        sa.ForeignKeyConstraint(["person_id"], ["person.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("person_id"),
    )
    op.create_table(
        "mattermost_lidmaatschap",
        sa.Column(
            "id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column(
            "scope_type",
            sa.String(),
            nullable=False,
            comment="eenheid|samenwerkingsverband",
        ),
        sa.Column("scope_id", sa.UUID(), nullable=False),
        sa.Column("team_id", sa.String(), nullable=False),
        sa.Column("channel_ids", sa.JSON(), nullable=False),
        sa.Column(
            "met_subeenheden",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column("created_by_id", sa.UUID(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["created_by_id"], ["person.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "scope_type", "scope_id", "team_id", name="uq_mattermost_lidmaatschap"
        ),
    )
    op.create_index(
        "ix_mattermost_lidmaatschap_scope_id",
        "mattermost_lidmaatschap",
        ["scope_id"],
        unique=False,
    )
    op.create_table(
        "org_plaat",
        sa.Column(
            "id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("soort", sa.String(), nullable=False, comment="gedateerd|scenario"),
        sa.Column("peildatum", sa.Date(), nullable=True),
        sa.Column(
            "volgorde", sa.Integer(), server_default=sa.text("0"), nullable=False
        ),
        sa.Column("nav", sa.String(), nullable=False),
        sa.Column("titel", sa.String(), nullable=False),
        sa.Column("bijschrift", sa.Text(), nullable=False),
        sa.Column("bijschrift_abd", sa.Text(), nullable=True),
        sa.Column("viewbox_hoogte", sa.Integer(), nullable=False),
        sa.Column(
            "layout",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            comment="{nodes: [...], edges: [...]}, see schema/org_plaat.py",
        ),
        sa.Column("layout_sha256", sa.String(), nullable=False),
        sa.Column(
            "kring_id",
            sa.UUID(),
            nullable=True,
            comment="Circle whose members the plate should show (zonder plek check)",
        ),
        sa.Column("bevroren_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["kring_id"], ["kring.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_index(
        "ix_mattermost_lidmaatschap_created_by_id",
        "mattermost_lidmaatschap",
        ["created_by_id"],
        unique=False,
    )
    op.create_index("ix_org_plaat_kring_id", "org_plaat", ["kring_id"], unique=False)
    op.add_column(
        "person",
        sa.Column(
            "alleen_rol_tonen",
            sa.Boolean(),
            server_default="false",
            nullable=False,
            comment="Objection to the name on org plates: show the role instead",
        ),
    )
    op.add_column(
        "person",
        sa.Column(
            "privacykeuze_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When the person saw the name/photo notice and made their choice",
        ),
    )

    # The plate roles are system roles: granted without an eenheid.
    op.drop_constraint("ck_person_role_scope", "person_role", type_="check")
    op.create_check_constraint(
        "ck_person_role_scope", "person_role", _scope_check(_NEW_SYSTEM_ROLES)
    )

    bind = op.get_bind()
    for pid, cat in _PERMISSIONS:
        bind.execute(
            sa.text(
                "INSERT INTO permission (id, category) VALUES (:pid, :cat) "
                "ON CONFLICT (id) DO NOTHING"
            ),
            {"pid": pid, "cat": cat},
        )
    for role_id, naam, description, rank, perms in _ROLES:
        bind.execute(
            sa.text(
                "INSERT INTO role (id, naam, description, level, rank) "
                "VALUES (:id, :naam, :description, 'system', :rank) "
                "ON CONFLICT (id) DO NOTHING"
            ),
            {"id": role_id, "naam": naam, "description": description, "rank": rank},
        )
        for pid in perms:
            bind.execute(
                sa.text(
                    "INSERT INTO role_permission (role_id, permission_id) "
                    "VALUES (:rid, :pid) ON CONFLICT DO NOTHING"
                ),
                {"rid": role_id, "pid": pid},
            )
    for pid, _cat in _PERMISSIONS:
        bind.execute(
            sa.text(
                "INSERT INTO role_permission (role_id, permission_id) "
                "VALUES ('super_admin', :pid) ON CONFLICT DO NOTHING"
            ),
            {"pid": pid},
        )


def downgrade() -> None:
    bind = op.get_bind()
    role_ids = [r[0] for r in _ROLES]
    perm_ids = [p[0] for p in _PERMISSIONS]
    bind.execute(
        sa.text("DELETE FROM person_role WHERE role_id = ANY(:ids)"), {"ids": role_ids}
    )
    bind.execute(
        sa.text(
            "DELETE FROM role_permission WHERE role_id = ANY(:rids) "
            "OR permission_id = ANY(:pids)"
        ),
        {"rids": role_ids, "pids": perm_ids},
    )
    bind.execute(sa.text("DELETE FROM role WHERE id = ANY(:ids)"), {"ids": role_ids})
    op.drop_constraint("ck_person_role_scope", "person_role", type_="check")
    op.create_check_constraint(
        "ck_person_role_scope", "person_role", _scope_check(_OLD_SYSTEM_ROLES)
    )
    bind.execute(
        sa.text("DELETE FROM permission WHERE id = ANY(:ids)"), {"ids": perm_ids}
    )
    op.drop_column("person", "privacykeuze_at")
    op.drop_column("person", "alleen_rol_tonen")
    op.drop_index("ix_org_plaat_kring_id", table_name="org_plaat")
    op.drop_table("org_plaat")
    op.drop_index(
        "ix_mattermost_lidmaatschap_scope_id", table_name="mattermost_lidmaatschap"
    )
    op.drop_index(
        "ix_mattermost_lidmaatschap_created_by_id",
        table_name="mattermost_lidmaatschap",
    )
    op.drop_table("mattermost_lidmaatschap")
    op.drop_table("person_foto")
    op.drop_index(
        "ix_kring_samenwerkingsverband_samenwerkingsverband_id",
        table_name="kring_samenwerkingsverband",
    )
    op.drop_index(
        "ix_kring_samenwerkingsverband_kring_id",
        table_name="kring_samenwerkingsverband",
    )
    op.drop_table("kring_samenwerkingsverband")
    op.drop_index("ix_kring_eenheid_organisatie_eenheid_id", table_name="kring_eenheid")
    op.drop_index("ix_kring_eenheid_kring_id", table_name="kring_eenheid")
    op.drop_table("kring_eenheid")
    op.drop_table("kring")
