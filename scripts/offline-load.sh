#!/usr/bin/env bash
# offline-load.sh: run on the target host, from inside an offline bundle made by scripts/build-offline-bundle.sh.
#
# Checks every file against SHA256SUMS, loads the images, proves each loaded image is the pinned release content (by the
# image ID recorded when the bundle was built, or by the layer fingerprint where this engine numbers images differently),
# creates .env with generated secrets on a first install, adds the bundle's image settings to it and creates the evidence
# folder for the app's uid 1000. It never reaches the network and never prints a secret. INSTALL.md is the full procedure.
set -euo pipefail
cd "$(dirname "$0")"

die() { echo "offline-load: $*" >&2; exit 1; }
command -v docker >/dev/null || die "docker is required"
command -v sha256sum >/dev/null || die "sha256sum is required"

echo "1/6 checking files against SHA256SUMS"
sha256sum --check --quiet SHA256SUMS || die "a file does not match SHA256SUMS: the bundle is damaged or was changed"

echo "2/6 loading images"
gunzip -c images.tar.gz | docker load

# The engine's image ID depends on its image store (classic: config digest; containerd: manifest digest), the layer diff
# IDs do not: the fingerprint is the hash of those IDs, one per line, as computed by build-offline-bundle.sh.
echo "3/6 checking images"
while read -r plain id layers _ref; do
  [ -n "$plain" ] || continue
  got="$(docker image inspect --format '{{.Id}}' "$plain" 2>/dev/null)" || die "image $plain is not present after loading"
  if [ "$got" = "$id" ]; then
    echo "  ok  $plain"
    continue
  fi
  if [[ "$layers" =~ ^[0-9a-f]{64}$ ]]; then
    have="$(docker image inspect --format '{{range .RootFS.Layers}}{{println .}}{{end}}' "$plain" | sha256sum | cut -d' ' -f1)"
    [ "$have" = "$layers" ] || die "image $plain does not match the release (layers $have, expected $layers)"
    echo "  ok  $plain (layers match; this engine numbers images differently)"
  else
    die "image $plain has ID $got, expected $id; this bundle predates layer fingerprints, so the difference is likely this engine's containerd image store: rebuild the bundle with a newer build-offline-bundle.sh"
  fi
done < IMAGES.txt

echo "4/6 secrets"
# A first install builds .env completely, secrets included, before it gets its name: an interrupted run leaves no half-filled .env and the
# next run starts over. An existing .env is kept: a new database password would not match the existing volume, and a new
# MFA_ENCRYPTION_KEY would break the existing MFA enrolments. Values go to the file only and are never printed.
fresh=0
if [ ! -f .env ]; then
  fresh=1
  rm -f .env.new
  (umask 077; cp .env.example .env.new)
  chmod 0600 .env.new
  for key in POSTGRES_PASSWORD APP_DB_PASSWORD LOCAL_AUTH_SECRET MFA_ENCRYPTION_KEY SETUP_TOKEN; do
    if command -v openssl >/dev/null; then
      secret="$(openssl rand -hex 32)"
    else
      secret="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')"
    fi
    [ "${#secret}" -eq 64 ] || die "could not generate $key"
    sed -i "/^#\? *${key}=/d" .env.new
    echo "${key}=${secret}" >> .env.new
    echo "  $key generated"
  done
  mv .env.new .env
else
  for key in POSTGRES_PASSWORD APP_DB_PASSWORD LOCAL_AUTH_SECRET MFA_ENCRYPTION_KEY; do
    current="$(grep -m1 "^${key}=" .env | cut -d= -f2- | sed 's/[[:space:]]\{1,\}#.*$//; s/^[[:space:]]*//; s/[[:space:]]*$//' || true)"
    if [ -n "$current" ]; then
      echo "  $key already set"
    elif [ "$key" = MFA_ENCRYPTION_KEY ]; then
      echo "  warning: $key is blank: second factors are encrypted with a key derived from LOCAL_AUTH_SECRET. Set it before anyone enrols; setting it later ends the existing enrolments" >&2
    else
      echo "  warning: $key is blank in the existing .env and must be set by hand (if this first install never started, delete .env and run this script again)" >&2
    fi
  done
fi
chmod 0600 .env

echo "5/6 image settings for docker compose"
while IFS='=' read -r key value; do
  [ -n "$key" ] || continue
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*|${key}=${value}|" .env
  else
    echo "${key}=${value}" >> .env
  fi
  echo "  $key=$value"
done < offline.env

echo "6/6 evidence folder"
# The app runs as uid 1000 (the image's node user) and will not start when it cannot write the evidence folder. Docker
# creates a missing bind-mount folder owned by root, so the loader creates it first and gives it to uid 1000.
evidence="$(grep -m1 '^EVIDENCE_DIR=' .env | cut -d= -f2- | sed 's/[[:space:]]\{1,\}#.*$//; s/^[[:space:]]*//; s/[[:space:]]*$//' || true)"
evidence="${evidence:-./data/evidence}"
created=0
if [ ! -d "$evidence" ]; then
  mkdir -p "$evidence" || die "cannot create the evidence folder $evidence: run this script with sudo"
  created=1
fi
if [ "$(stat -c %u "$evidence")" = 1000 ]; then
  echo "  ok  $evidence (uid 1000)"
elif [ "$(id -u)" = 0 ]; then
  chown -R 1000:1000 "$evidence"
  echo "  $evidence now belongs to uid 1000"
else
  echo "  warning: $evidence must belong to uid 1000 or the app will not start: sudo chown -R 1000:1000 \"$evidence\"" >&2
fi
if [ "$created" = 1 ]; then
  chmod 0700 "$evidence"
fi

echo
echo "Loaded. Review .env (INSTALL.md, section 3: host paths, proxy settings), then start with"
echo "  docker compose up -d --pull never"
if [ "$fresh" = 1 ]; then
  echo "The setup wizard asks for SETUP_TOKEN. Read it on this host with: grep '^SETUP_TOKEN=' .env"
fi
