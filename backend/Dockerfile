# A fixed version, in a stage of its own so that Dependabot proposes the next one.
FROM ghcr.io/astral-sh/uv:0.14.0 AS uv


FROM python:3.13-slim AS deps

COPY --from=uv /uv /uvx /bin/

WORKDIR /app

COPY pyproject.toml uv.lock* ./
# Without pytest, mypy and the like: the image only runs the app.
RUN uv sync --frozen --no-install-project --no-dev


# Het sprekermodel waarmee de debat-tijdlijn stemmen uit elkaar houdt
# (WeSpeaker ResNet34-LM, CC BY 4.0). 26 MB aan binair bestand hoort niet
# in git, dus het wordt hier opgehaald: vastgepind op een revisie en op de
# SHA-256 van het bestand, beide in het script. Een eigen stage, zodat de
# laag alleen opnieuw wordt gemaakt als het script verandert.
#
# Lukt de download niet, dan slaagt de build toch en is de map leeg: de
# tijdlijn zet een regel dan op tijd bij een spreker, zoals voorheen. Klopt
# de checksum niet, dan faalt de build.
FROM python:3.13-slim AS stemmodel
COPY scripts/fetch_stem_model.py /tmp/fetch_stem_model.py
RUN python /tmp/fetch_stem_model.py /models/voxceleb_resnet34_LM.onnx


FROM python:3.13-slim

# pg_dump en psql, voor de back-up bij Beheer.
RUN apt-get update && apt-get install -y --no-install-recommends \
    postgresql-client \
    && rm -rf /var/lib/apt/lists/*

# Claude Code CLI: de enige route waarlangs een abonnementstoken
# (CLAUDE_CODE_OAUTH_TOKEN uit `claude setup-token`) werkt. De Anthropic SDK
# accepteert dat token niet, dus zonder deze binary valt de LLM-laag terug
# op een API-sleutel die per token afrekent. De install faalt zacht: een
# image zonder CLI werkt gewoon, alleen die ene route niet.
#
# npm gaat er na de install weer uit (de CLI draait op node, niet op npm),
# en de apt-lists worden binnen dezelfde laag opgeruimd — ook op het
# faalpad, anders houdt een mislukte install de cache in de image.
#
# Een vaste versie: wat in de image komt verandert alleen met een wijziging
# hier. Dependabot ziet deze niet, dus af en toe met de hand verhogen.
ARG CLAUDE_CODE_VERSION=2.1.358
RUN set -eux; \
    { apt-get update \
      && apt-get install -y --no-install-recommends nodejs npm \
      && npm install -g "@anthropic-ai/claude-code@$CLAUDE_CODE_VERSION" \
      && apt-get purge -y npm \
      && apt-get autoremove -y; } \
    || echo "Claude CLI install gefaald; abonnementsroute niet beschikbaar"; \
    rm -rf /var/lib/apt/lists/* /root/.npm /tmp/*

# Leesbaar voor elke UID: ZAD/OpenShift draait de container vaak onder een
# willekeurige gebruiker.
COPY --from=stemmodel /models /models
ENV DEBAT_STEM_MODEL_PATH=/models/voxceleb_resnet34_LM.onnx

RUN useradd --create-home --uid 1001 appuser && \
    mkdir -p /data/bijlagen/chat /data/bijlagen/leads /data/bijlagen/taken /data/bijlagen/verslagen /data/bijlagen/fotos && \
    chgrp -R 0 /data && \
    chmod -R g=u /data

# De Claude CLI schrijft zijn configuratie in $HOME. ZAD/OpenShift draait
# de container vaak onder een willekeurige UID uit groep 0, en dan is $HOME
# `/` en niet schrijfbaar — de CLI faalt dan op elke call. Deze map is
# groepschrijfbaar volgens hetzelfde patroon als /data, en `entrypoint.sh`
# wijst HOME hierheen als het bestaande HOME niet schrijfbaar is.
RUN mkdir -p /home/claude && \
    chgrp -R 0 /home/claude && \
    chmod -R g=u /home/claude

COPY --from=uv /uv /uvx /bin/

WORKDIR /app

# The packages in a layer of their own, before the code: 150 MB that stays the
# same until uv.lock changes. Together with the code it was sent again with
# every release, until the image cache of ZAD was full (January 2027).
COPY --from=deps --chown=appuser:appuser /app/.venv /app/.venv
# With age-recipients.txt, which CI puts in the build context.
COPY --chown=appuser:appuser . /app

USER 1001

# Activate venv via PATH — entrypoint uses python/alembic/uvicorn directly
ENV PATH="/app/.venv/bin:$PATH"
# The project itself is not installed in the venv, so say where it is.
ENV PYTHONPATH=/app

# Force unbuffered stdout/stderr — without this Python buffers when stdout
# is not a TTY, so the worker's log lines (and crash tracebacks) sit in the
# buffer until the process exits, making operational issues invisible.
ENV PYTHONUNBUFFERED=1

ARG GIT_SHA=""
ARG BUILD_TIME=""
ENV GIT_SHA=$GIT_SHA
ENV BUILD_TIME=$BUILD_TIME

EXPOSE 8080

ENTRYPOINT ["sh", "/app/entrypoint.sh"]
