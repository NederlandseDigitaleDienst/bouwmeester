#!/bin/sh
set -e

# Activate the venv directly — avoids uv run which tries to
# re-install the project and fails on read-only .pth files.
export PATH="/app/.venv/bin:$PATH"

# Bijlagen go to object storage when OBJECT_STORE_BUCKET_NAME is set
# (production, see core/blob_store.py). Only without it do they live in
# /data/bijlagen, and only then does that directory have to be writable.
if [ -z "${OBJECT_STORE_BUCKET_NAME:-}" ]; then
    # Ensure bijlagen directories exist (volume mounts may override image dirs)
    mkdir -p /data/bijlagen/chat /data/bijlagen/leads /data/bijlagen/verslagen /data/bijlagen/fotos 2>/dev/null || true

    # Verify write access — fail fast with actionable error
    if ! touch /data/bijlagen/chat/.write_test_$$ 2>/dev/null; then
        echo "ERROR: /data/bijlagen/chat is not writable"
        echo "Current user: $(id)"
        ls -la /data/bijlagen/ 2>/dev/null || ls -la /data/ 2>/dev/null || true
        exit 1
    fi
    rm -f /data/bijlagen/chat/.write_test_$$ 2>/dev/null || true
fi

# De Claude CLI (abonnementsroute voor de LLM-laag) schrijft configuratie in
# $HOME. ZAD draait de container onder een willekeurige UID uit groep 0, en
# dan wijst $HOME naar `/` — niet schrijfbaar, dus elke CLI-call zou falen.
# Wijk in dat geval uit naar de groepschrijfbare map uit de image. Geen
# harde fout: zonder CLI valt de LLM-laag terug op de API-sleutel of VLAM.
if ! touch "${HOME:-/}/.write_test_$$" 2>/dev/null; then
    export HOME=/home/claude
    echo "[entrypoint] HOME niet schrijfbaar; uitgeweken naar $HOME voor de Claude CLI"
else
    rm -f "${HOME}/.write_test_$$" 2>/dev/null || true
fi

echo "Running database migrations..."
alembic upgrade head

echo "Starting background worker..."
# `-u` forces unbuffered stdout/stderr so worker logs surface immediately
# in container logs, even before the buffer would normally flush.
python -u -m bouwmeester.worker &
WORKER_PID=$!
echo "Worker PID=$WORKER_PID"

# If the worker dies, log it loudly so the cause is visible in container
# logs instead of failing silently. We don't restart from here — Beheer >
# Systeem now surfaces the loop status, so the right fix is operator-driven.
# `kill -0` polling works across shells (busybox sh, dash, bash) where
# `wait` on a non-direct-child can fail.
(
    while kill -0 "$WORKER_PID" 2>/dev/null; do
        sleep 30
    done
    echo "[entrypoint] WORKER PID $WORKER_PID EXITED — Mattermost meelezen, FCC sync, parlementair-import en opdracht-taken zijn nu uit. Zie Beheer > Systeem."
) &

echo "Starting uvicorn..."
exec uvicorn bouwmeester.core.app:create_app --factory --host 0.0.0.0 --port 8080 --proxy-headers --forwarded-allow-ips='127.0.0.1'
