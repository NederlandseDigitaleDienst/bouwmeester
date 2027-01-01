"""A Mattermost thread as text for the language model."""

import asyncio

from bouwmeester.services.mattermost_service import MattermostService

# A longer thread is a discussion; then the last posts count.
MAX_POSTS = 30
MAX_POST_CHARS = 4000


def post_text(post: dict) -> str:
    """What a post says, also when it says it in an attachment (our alerts)."""
    parts = [post.get("message") or ""]
    for attachment in (post.get("props") or {}).get("attachments") or []:
        if isinstance(attachment, dict):
            parts += [
                str(attachment.get(key) or "") for key in ("pretext", "title", "text")
            ]
    return "\n".join(p.strip() for p in parts if p.strip())


async def thread_text(
    service: MattermostService,
    root_id: str,
    *,
    until: int,
    after: int = 0,
    bot_user_id: str | None,
    with_bot: bool = False,
    without_post_id: str | None = None,
    max_post_chars: int = MAX_POST_CHARS,
) -> str | None:
    """The thread up to *until*, oldest first, with who wrote what.

    None when it cannot be fetched or has nothing to read.
    """
    posts = [
        post
        for post in await service.get_post_thread(root_id)
        if (not after or (post.get("create_at") or 0) > after)
        and (not until or (post.get("create_at") or 0) <= until)
    ]
    return await as_text(
        service,
        posts,
        bot_user_id=bot_user_id,
        with_bot=with_bot,
        without_post_id=without_post_id,
        max_post_chars=max_post_chars,
    )


async def as_text(
    service: MattermostService,
    thread: list[dict],
    *,
    bot_user_id: str | None,
    with_bot: bool = False,
    without_post_id: str | None = None,
    max_post_chars: int = MAX_POST_CHARS,
    files: dict[str, str] | None = None,
) -> str | None:
    """These posts with who wrote what; *files* holds the text under a post.

    What the bot wrote is left out unless *with_bot*: for a lead its own
    confirmations say nothing, but a question can be about an alert it placed.
    """
    files = files or {}
    posts = []
    for post in thread:
        own = bool(bot_user_id) and post.get("user_id") == bot_user_id
        text = post_text(post) if with_bot else (post.get("message") or "").strip()
        text = text[:max_post_chars]
        if under := files.get(post.get("id") or ""):
            text = f"{text}\n\n{under}".strip()
        if not text or (own and not with_bot) or post.get("id") == without_post_id:
            continue
        posts.append((post.get("user_id") or "", own, text))
    # The first post usually says what it is about; of a long thread keep that
    # one and fill up from the end.
    if len(posts) > MAX_POSTS:
        posts = [posts[0], *posts[-(MAX_POSTS - 1) :]]
    writers = list(dict.fromkeys(u for u, own, _ in posts if u and not own))
    names: dict[str, str] = {}
    if writers:
        # The first alone: it also reads the settings from the database.
        names[writers[0]] = await service.get_username(writers[0])
        rest = await asyncio.gather(*map(service.get_username, writers[1:]))
        names.update(zip(writers[1:], rest, strict=True))
    return (
        "\n\n".join(
            f"[{'Bouwmeester' if own else names.get(user_id) or 'onbekend'}]: {text}"
            for user_id, own, text in posts
        )
        or None
    )
