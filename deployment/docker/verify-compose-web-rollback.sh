#!/usr/bin/env bash
set -euo pipefail

# Compose uses fixed container names and host ports. Run this only on the
# disposable GitHub-hosted runner that started the clean release.
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || -z ${RUNNER_TEMP:-} ]]; then
  echo 'This check requires a disposable GitHub-hosted runner.' >&2
  exit 1
fi
env_file=${1:?Pass the temporary Compose environment file}
tmp=$(mktemp -d "$RUNNER_TEMP/orbin-rollback-XXXXXX")
baseline_tag="orbin-ci-web:baseline-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
candidate_tag="orbin-ci-web:candidate-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
compose=(docker compose --env-file "$env_file")
override="$tmp/override.yml"
promoting=false

select_image() {
  printf 'services:\n  web:\n    image: %s\n' "$1" > "$override"
}
recreate_web() {
  "${compose[@]}" -f docker-compose.yml -f "$override" up -d --no-build --pull never --no-deps --force-recreate web
}
verify_web() {
  local marker=$1 image=$2 container actual
  container=$("${compose[@]}" ps -q web)
  [[ -n $container ]]
  actual=$(docker inspect --format '{{.Image}}' "$container")
  [[ $actual == "$image" ]]
  docker exec "$container" node -e "(async()=>{const fs=require('fs');if(fs.existsSync('/app/.orbin-ci-release-marker')!==$marker)process.exit(1);for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:3000/login')).ok)return}catch{}await new Promise(r=>setTimeout(r,1000))}process.exit(1)})()"
}
cleanup() {
  local result=$?
  set +e
  if [[ $promoting == true ]]; then
    select_image "$baseline_tag"
    recreate_web
  fi
  docker image rm "$candidate_tag" "$baseline_tag" >/dev/null 2>&1
  rm -f "$tmp/Dockerfile" "$tmp/marker" "$override"
  rmdir "$tmp"
  exit "$result"
}
trap cleanup EXIT

baseline=$("${compose[@]}" ps -q web)
[[ -n $baseline ]]
baseline_id=$(docker inspect --format '{{.Image}}' "$baseline")
docker image tag "$baseline_id" "$baseline_tag"
verify_web false "$baseline_id"

printf 'candidate\n' > "$tmp/marker"
printf 'FROM %s\nCOPY marker /app/.orbin-ci-release-marker\n' "$baseline_tag" > "$tmp/Dockerfile"
docker build --tag "$candidate_tag" "$tmp"
candidate_id=$(docker image inspect --format '{{.Id}}' "$candidate_tag")
[[ $candidate_id != "$baseline_id" ]]

select_image "$candidate_tag"
promoting=true
recreate_web
verify_web true "$candidate_id"
select_image "$baseline_tag"
recreate_web
verify_web false "$baseline_id"
promoting=false
echo 'Web image promotion and rollback passed.'
