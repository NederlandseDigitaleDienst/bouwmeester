"""An image in a message to the model."""

import base64


def image_part(content: bytes, content_type: str) -> dict:
    """The part of a multimodal message that holds the image itself."""
    data = base64.b64encode(content).decode("ascii")
    return {
        "type": "image_url",
        "image_url": {"url": f"data:{content_type};base64,{data}"},
    }
