#!/usr/bin/env bash
# Says what docker.yml has to do, as lines for $GITHUB_OUTPUT.
#
# The version of an image is the last commit that changed what is in it, not the
# commit that is being deployed. So a change to the screens leaves the backend
# alone, and a run that was skipped because a newer one came is not missed.
set -euo pipefail

backend=$(git log -1 --format=%H -- backend age-recipients.txt ':(exclude)backend/tests')
frontend=$(git log -1 --format=%H -- frontend docs ':(exclude,glob)frontend/**/*.test.*' ':(exclude)frontend/e2e')
backend=${backend::7}
frontend=${frontend::7}

# A tag (v1.2) goes on the image as well, so then it is always built.
missing() {
  [[ "${GITHUB_REF:-}" == refs/tags/* ]] || ! docker manifest inspect "$IMAGE_PREFIX/$1" > /dev/null 2>&1
}
ask() { curl -fsS --max-time 10 "$1" 2> /dev/null | tr -d '[:space:]"' | head -c 100 || true; }

images=()
missing "backend:sha-$backend" && images+=("{\"image\":\"backend\",\"target\":\"\",\"version\":\"$backend\"}")
missing "frontend:sha-$frontend" && images+=("{\"image\":\"frontend\",\"target\":\"production\",\"version\":\"$frontend\"}")

deploy=()
[ "$(ask https://component-2.bouwmeester.rijks.app/api/health/version)" = "$backend" ] || deploy+=(backend)
[ "$(ask https://bouwmeester.rijks.app/version.txt)" = "$frontend" ] || deploy+=(frontend)

echo "backend=$backend"
echo "frontend=$frontend"
echo "images=[$(IFS=,; echo "${images[*]:-}")]"
echo "deploy=${deploy[*]:-}"
