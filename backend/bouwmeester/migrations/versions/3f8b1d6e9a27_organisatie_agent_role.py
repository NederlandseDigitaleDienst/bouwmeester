"""Rol voor een agent die de organisatie bijwerkt

Revision ID: 3f8b1d6e9a27
Revises: 7c2e4a9b6d15
Create Date: 2027-01-01 15:00:00.000000

Adds the system role ``organisatie_agent``. It uses permissions that exist;
what it may do with them is in ``core/organisation_agent.py``.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "3f8b1d6e9a27"
down_revision: str | None = "7c2e4a9b6d15"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROLE = "organisatie_agent"
_PERMISSIONS = ("org:create", "people:read", "people:create", "people:update")
_OLD = "'super_admin', 'platform_admin', 'orgplaat_lezer', 'orgplaat_bewerker'"
_NEW = f"{_OLD}, '{_ROLE}'"


def _set_scope_check(roles: str) -> None:
    op.drop_constraint("ck_person_role_scope", "person_role", type_="check")
    op.create_check_constraint(
        "ck_person_role_scope",
        "person_role",
        f"(role_id IN ({roles}) AND organisatie_eenheid_id IS NULL)"
        f" OR (role_id NOT IN ({roles}) AND organisatie_eenheid_id IS NOT NULL)",
    )


def upgrade() -> None:
    _set_scope_check(_NEW)
    bind = op.get_bind()
    bind.execute(
        sa.text(
            "INSERT INTO role (id, naam, description, level, rank) "
            "VALUES (:id, 'Organisatie bijwerken (agent)', :description, "
            "'system', 12)"
        ),
        {
            "id": _ROLE,
            "description": (
                "Alleen voor een agent: eenheden en mensen zonder account "
                "toevoegen en bijwerken, niet verwijderen of samenvoegen."
            ),
        },
    )
    for permission in _PERMISSIONS:
        bind.execute(
            sa.text(
                "INSERT INTO role_permission (role_id, permission_id) "
                "VALUES (:role, :permission)"
            ),
            {"role": _ROLE, "permission": permission},
        )


def downgrade() -> None:
    bind = op.get_bind()
    for table, column in (
        ("person_role", "role_id"),
        ("role_permission", "role_id"),
        ("role", "id"),
    ):
        bind.execute(
            sa.text(f"DELETE FROM {table} WHERE {column} = :role"), {"role": _ROLE}
        )
    _set_scope_check(_OLD)
