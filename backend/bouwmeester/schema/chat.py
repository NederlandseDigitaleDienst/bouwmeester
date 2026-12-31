"""Pydantic schemas for AI chat feature."""

from pydantic import BaseModel, ConfigDict, Field


class ChatMention(BaseModel):
    """An entity referenced via @ or # in the chat message."""

    id: str
    label: str
    type: str  # "person" | "organisatie" | "node" | "task" | "tag"


class ChatContext(BaseModel):
    """Current UI context sent with each chat message."""

    page: str = ""
    node_id: str | None = None
    node_title: str | None = None
    node_type: str | None = None
    node_description: str | None = None
    task_id: str | None = None
    task_title: str | None = None
    lead_id: str | None = None
    lead_title: str | None = None
    mentions: list[ChatMention] = []
    # What the screen has loaded: the keys of the queries in use, with the ids
    # and filters in them. That tells which window is open over the page.
    scherm: list[str] = Field(default=[], max_length=60)


class ChatAttachmentResponse(BaseModel):
    """Metadata for an uploaded chat attachment."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    bestandsnaam: str
    content_type: str
    bestandsgrootte: int


class ChatRequest(BaseModel):
    """Incoming chat message from the frontend."""

    message: str = Field(max_length=2000)
    conversation_id: str | None = None
    context: ChatContext | None = None
    attachment_ids: list[str] = []


class ChatAction(BaseModel):
    """A completed tool action taken by the assistant."""

    tool_name: str
    description: str
    result_summary: str = ""
    entity_id: str | None = None
    entity_type: str | None = None
    gelukt: bool = True


class ChatActionDetail(BaseModel):
    """One line on the card of a change: what it is about, or a new value."""

    label: str
    waarde: str


class PendingAction(BaseModel):
    """A write action awaiting user confirmation."""

    action_id: str
    tool_name: str
    arguments: dict
    description: str
    details: list[ChatActionDetail] = []
    waarschuwing: str | None = None


class ChatMessage(BaseModel):
    """A single message in the conversation."""

    role: str  # "user" | "assistant"
    content: str
    actions: list[ChatAction] = []
    pending_actions: list[PendingAction] = []
    attachments: list[ChatAttachmentResponse] = []
    # Not done yet: ask for the rest with /chat/continue, and show this step.
    verder: bool = False
    stap: str = ""


class ChatResponse(BaseModel):
    """Response to a chat message."""

    conversation_id: str
    message: ChatMessage
    available: bool = True


class ChatConversationHistoryResponse(BaseModel):
    """Full conversation history returned to the frontend."""

    conversation_id: str
    messages: list[ChatMessage]
    # The last question has no answer yet; /chat/continue gives it.
    bezig: bool = False


class ChatContinueRequest(BaseModel):
    """Let the assistant go on with a question it is still working on."""

    conversation_id: str


class ChatConfirmRequest(BaseModel):
    """Confirm or reject a pending write action."""

    conversation_id: str
    action_id: str
    approved: bool


class ChatConfirmResponse(BaseModel):
    """Result of confirming/rejecting a pending action."""

    message: ChatMessage
    success: bool
