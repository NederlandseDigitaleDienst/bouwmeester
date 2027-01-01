"""One alembic head: with two, ``alembic upgrade head`` fails and no backend starts."""

from scripts.migration_head import HEAD_FILE, migration_heads


def test_there_is_one_head():
    heads = migration_heads()
    assert len(heads) == 1, f"Point one at the other, or add a merge: {heads}"


def test_the_head_file_names_the_last_migration():
    """Git then refuses to merge two pull requests that each add a migration."""
    assert HEAD_FILE.read_text().strip() in migration_heads(), (
        "Run `just migration-head` and commit the file"
    )
