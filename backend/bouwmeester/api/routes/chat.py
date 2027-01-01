"""API routes for AI chat feature."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.rate_limit import InMemoryRateLimiter
from bouwmeester.core.storage import (
    blob_download,
    chat_key,
    read_upload_content,
    store_upload,
    validate_upload,
)
from bouwmeester.models.chat_attachment import ChatAttachment
from bouwmeester.schema.chat import (
    ChatAttachmentResponse,
    ChatConfirmRequest,
    ChatConfirmResponse,
    ChatContinueRequest,
    ChatConversationHistoryResponse,
    ChatMessage,
    ChatRequest,
    ChatResponse,
)
from bouwmeester.services.chat_api import ChatApi
from bouwmeester.services.chat_service import ChatService
from bouwmeester.services.llm import get_llm_service_for
from bouwmeester.services.llm.base import DataSensitivity

router = APIRouter(prefix="/chat", tags=["chat"])

# Questions per person: each one is several calls to the model.
_question_limiter = InMemoryRateLimiter(window=300, max_requests=60)


@router.post(
    "/upload",
    response_model=ChatAttachmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_chat_attachment(
    file: UploadFile,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> ChatAttachmentResponse:
    """Upload a file for use in chat messages."""
    content_type = file.content_type or ""
    content = await read_upload_content(file)
    validate_upload(content, content_type)

    attachment_id = uuid.uuid4()
    filename, relative_path = await store_upload(
        content,
        file.filename or "bijlage",
        prefix="chat",
        item_id=attachment_id,
        content_type=content_type,
    )
    person_id = current_user.id if current_user else None

    attachment = ChatAttachment(
        id=attachment_id,
        person_id=person_id,
        bestandsnaam=filename,
        content_type=content_type,
        bestandsgrootte=len(content),
        pad=relative_path,
    )
    db.add(attachment)
    await db.flush()
    await db.refresh(attachment)

    return ChatAttachmentResponse(
        id=str(attachment.id),
        bestandsnaam=attachment.bestandsnaam,
        content_type=attachment.content_type,
        bestandsgrootte=attachment.bestandsgrootte,
    )


@router.get("/attachments/{attachment_id}/preview")
async def preview_chat_attachment(
    attachment_id: uuid.UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Serve a chat attachment for preview/thumbnail."""
    stmt = select(ChatAttachment).where(ChatAttachment.id == attachment_id)
    # Scope access: authenticated users see own + unowned attachments;
    # unauthenticated users see only unowned attachments.
    if current_user:
        stmt = stmt.where(
            ChatAttachment.person_id.in_([current_user.id])
            | ChatAttachment.person_id.is_(None)
        )
    else:
        stmt = stmt.where(ChatAttachment.person_id.is_(None))
    result = await db.execute(stmt)
    attachment = result.scalar_one_or_none()

    if not attachment:
        raise HTTPException(status_code=404, detail="Bijlage niet gevonden")

    # Serve images with their real content type so <img> tags and inline
    # preview work.  Non-image types get application/octet-stream to
    # prevent browsers from rendering potentially dangerous content
    # (HTML, SVG, etc.) inline.
    ct = attachment.content_type or ""
    media_type = ct if ct.startswith("image/") else "application/octet-stream"
    return await blob_download(
        chat_key(attachment.pad), attachment.bestandsnaam, media_type
    )


@router.get("/{conversation_id}", response_model=ChatConversationHistoryResponse)
async def get_chat_history(
    conversation_id: str,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> ChatConversationHistoryResponse:
    """Return the full message history for a conversation."""
    person_id = current_user.id if current_user else None
    chat = ChatService(llm=None, db=db, person_id=person_id)  # type: ignore[arg-type]
    try:
        cid, messages = await chat.get_history(conversation_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Conversatie niet gevonden")
    return ChatConversationHistoryResponse(
        conversation_id=cid,
        messages=messages,
        bezig=chat.bezig,
    )


@router.post("", response_model=ChatResponse)
async def send_chat_message(
    request: ChatRequest,
    http_request: Request,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> ChatResponse:
    """Send a chat message and receive a response with optional tool actions."""
    if current_user is not None:
        _question_limiter.check_key(str(current_user.id))
    service = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, db)
    if not service:
        return ChatResponse(
            conversation_id=request.conversation_id or "",
            message=ChatMessage(
                role="assistant",
                content=(
                    "De AI-assistent is momenteel niet"
                    " beschikbaar. Configureer een"
                    " LLM-provider in de beheerinstellingen."
                ),
            ),
            available=False,
        )

    person_id = current_user.id if current_user else None
    api = ChatApi(http_request, db, person_id)
    chat = ChatService(service, db, person_id=person_id, api=api)
    context = request.context.model_dump() if request.context else None
    conversation_id, message = await chat.send_message(
        message=request.message,
        conversation_id=request.conversation_id,
        context=context,
        attachment_ids=request.attachment_ids,
    )
    return ChatResponse(conversation_id=conversation_id, message=message)


@router.post("/continue", response_model=ChatResponse)
async def continue_chat(
    request: ChatContinueRequest,
    http_request: Request,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> ChatResponse:
    """Go on with a question that took longer than one request."""
    service = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, db)
    if not service:
        raise HTTPException(
            status_code=503, detail="De AI-assistent is niet beschikbaar."
        )
    person_id = current_user.id if current_user else None
    api = ChatApi(http_request, db, person_id)
    chat = ChatService(service, db, person_id=person_id, api=api)
    try:
        message = await chat.continue_conversation(request.conversation_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Conversatie niet gevonden")
    return ChatResponse(conversation_id=request.conversation_id, message=message)


@router.post("/confirm", response_model=ChatConfirmResponse)
async def confirm_chat_action(
    request: ChatConfirmRequest,
    http_request: Request,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> ChatConfirmResponse:
    """Confirm or reject a pending write action from the chat."""
    service = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, db)
    if not service:
        return ChatConfirmResponse(
            message=ChatMessage(
                role="assistant",
                content="De AI-assistent is niet beschikbaar.",
            ),
            success=False,
        )

    person_id = current_user.id if current_user else None
    api = ChatApi(http_request, db, person_id)
    chat = ChatService(service, db, person_id=person_id, api=api)
    message = await chat.confirm_action(
        conversation_id=request.conversation_id,
        action_id=request.action_id,
        approved=request.approved,
    )
    return ChatConfirmResponse(message=message, success=True)
