"""Repository for Tag CRUD and tree queries."""

from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.tag import LeadTag, NodeTag, Tag
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.schema.tag import TagCreate


class TagRepository(BaseRepository[Tag]):
    model = Tag

    async def get_all(self) -> list[Tag]:
        """Get all tags (flat list)."""
        stmt = select(Tag).order_by(Tag.name)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def names_without_leads(self, *, only_tree: bool = False) -> list[str]:
        """Tag names that may go to a provider for public data.

        A lead makes tags of its own, and such a name can be that of an
        organisation. So only what hangs on a node, or stands in the tree and
        on no lead. A loose tag without either may be left over from a lead.
        With *only_tree* the loose tags of nodes stay out as well.
        """
        in_tree = or_(Tag.parent_id.is_not(None), Tag.children.any())
        allowed = or_(Tag.node_tags.any(), ~Tag.lead_tags.any())
        if only_tree:
            allowed = and_(in_tree, allowed)
        else:
            allowed = or_(Tag.node_tags.any(), and_(in_tree, allowed))
        stmt = select(Tag.name).where(allowed).order_by(Tag.name)
        # A lead that the viewer may not see counts too.
        with unrestricted(self.session, "welke tags alleen van leads zijn"):
            return list(await self.session.scalars(stmt))

    async def get_tree(self) -> list[Tag]:
        """Get root tags with children eagerly loaded (recursive)."""
        stmt = (
            select(Tag)
            .where(Tag.parent_id.is_(None))
            .options(selectinload(Tag.children, recursion_depth=5))
            .order_by(Tag.name)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_by_id(self, tag_id: UUID) -> Tag | None:
        return await self.session.get(Tag, tag_id)

    async def get_by_name(self, name: str) -> Tag | None:
        stmt = select(Tag).where(Tag.name == name)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def id_of(self, tag_id: UUID | None, name: str | None) -> UUID | None:
        """The tag someone picked, or the one called *name*, made when new."""
        if tag_id or not name:
            return tag_id
        tag = await self.get_by_name(name) or await self.create(TagCreate(name=name))
        return tag.id

    async def get_by_names(self, names: list[str]) -> dict[str, Tag]:
        """Batch-load tags by name. Returns {name: Tag} dict."""
        if not names:
            return {}
        stmt = select(Tag).where(Tag.name.in_(names))
        result = await self.session.execute(stmt)
        return {tag.name: tag for tag in result.scalars().all()}

    async def search(self, query: str) -> list[Tag]:
        safe_q = escape_like(query)
        stmt = (
            select(Tag)
            .where(Tag.name.ilike(f"%{safe_q}%"))
            .order_by(Tag.name)
            .limit(20)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_by_node(self, node_id: UUID) -> list[NodeTag]:
        """Get all tags for a node, with tag relationship loaded."""
        stmt = (
            select(NodeTag)
            .where(NodeTag.node_id == node_id)
            .options(selectinload(NodeTag.tag))
            .order_by(NodeTag.created_at)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def add_tag_to_node(self, node_id: UUID, tag_id: UUID) -> NodeTag:
        node_tag = NodeTag(node_id=node_id, tag_id=tag_id)
        self.session.add(node_tag)
        await self.session.flush()
        await self.session.refresh(node_tag, ["tag"])
        return node_tag

    async def remove_tag_from_node(self, node_id: UUID, tag_id: UUID) -> bool:
        stmt = select(NodeTag).where(
            NodeTag.node_id == node_id, NodeTag.tag_id == tag_id
        )
        result = await self.session.execute(stmt)
        node_tag = result.scalar_one_or_none()
        if node_tag is None:
            return False
        await self.session.delete(node_tag)
        await self.session.flush()
        return True

    # --- Lead tag helpers ---

    async def get_by_lead(self, lead_id: UUID) -> list[LeadTag]:
        """Get all tags for a lead, with tag relationship loaded."""
        stmt = (
            select(LeadTag)
            .where(LeadTag.lead_id == lead_id)
            .options(selectinload(LeadTag.tag))
            .order_by(LeadTag.created_at)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def add_tag_to_lead(self, lead_id: UUID, tag_id: UUID) -> LeadTag:
        lead_tag = LeadTag(lead_id=lead_id, tag_id=tag_id)
        self.session.add(lead_tag)
        await self.session.flush()
        await self.session.refresh(lead_tag, ["tag"])
        return lead_tag

    async def remove_tag_from_lead(self, lead_id: UUID, tag_id: UUID) -> bool:
        stmt = select(LeadTag).where(
            LeadTag.lead_id == lead_id, LeadTag.tag_id == tag_id
        )
        result = await self.session.execute(stmt)
        lead_tag = result.scalar_one_or_none()
        if lead_tag is None:
            return False
        await self.session.delete(lead_tag)
        await self.session.flush()
        return True
