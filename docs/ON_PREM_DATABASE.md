# On-premises database and identity setup

## Why the application must not use the database admin account

Row-level security (RLS) is what keeps one tenant's data away from another. PostgreSQL **superusers and roles with
`BYPASSRLS` skip RLS entirely**, even with `FORCE ROW LEVEL SECURITY`. The app therefore connects as an ordinary role
(`grc_app` by default). `docker compose up` creates it automatically on a fresh volume
(`docker/postgres/10-app-role.sh`). The server checks its own role at startup: a SUPERUSER or BYPASSRLS role is refused
unless `NODE_ENV` is `development` or `test` (an unset `NODE_ENV` counts as production), so a `.env` that names `postgres`
as `DB_USER` cannot run in production by accident.

Required settings (in a `.env` file next to `docker-compose.yml`, or exported):

| Variable | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | database admin password (bootstrap only) |
| `APP_DB_PASSWORD` | password of the application role |
| `LOCAL_AUTH_SECRET` | 32+ random characters that sign sessions: `openssl rand -hex 32` |

## First-time setup

On a new installation there is no account yet. Open the application in a browser: when no platform administrator and no local user exist,
every address shows the **setup wizard** (`/#setup`) instead of the sign-in page. It asks for

1. your company name (this creates the first tenant),
2. the application owner's email and password (12+ characters): this account becomes the platform administrator and owns the tenant,
3. the compliance frameworks the organization is licensed for (CMMC Level 1, CMMC Level 2, NIST SP 800-53 Rev. 5; the first one chosen is the primary; CMMC Level 1 only if none is chosen; SOC 2 and HIPAA, and later changes, are made by a platform administrator),
4. optionally, the email addresses of teammates to invite.

When it finishes you are signed in, and the wizard shows one invitation link per teammate to copy and hand out (an air-gapped
server sends no email; the links are shown once, and new ones can be issued later under Team settings).

**The wizard locks itself permanently the moment it completes.** From then on `/setup` is an unknown path (it goes to the
sign-in page) and `POST /api/v1/setup` answers `409`. The lock is a database row that no code path deletes, so it stays closed
even if the administrator is later removed, and it is taken with one atomic insert, so two simultaneous requests cannot both
succeed. Setup is also closed whenever `PLATFORM_ADMIN_EMAILS` is set.

A fresh install is open until someone completes the wizard, so do that before exposing the server to a wider network. To make
that safe by construction, set `SETUP_TOKEN` (`openssl rand -hex 32`) in the app container's environment before the first
start: the wizard then asks for it, and a request without it is refused. `offline-load.sh` generates one on a first install.
While setup is open in production without a token, the server logs a `[Startup]` warning.

Recovery (a forgotten password, or an account that must exist before the wizard runs) is still possible on the server:

```bash
docker compose exec -e LOCAL_USER_PASSWORD='a long passphrase, 12+ chars' singularity-app \
  npm run auth:create-user -- you@example.mil "Your Name"
```

## Network exposure

The app listens on `APP_BIND_ADDRESS` (default `0.0.0.0`, all interfaces) and the compose file publishes `APP_PORT`
(default `3000`) on all interfaces, so the Unraid WebUI is reachable on the LAN out of the box. The server logs one line at
startup when it is bound to all interfaces. The app speaks plain HTTP; see
`docs/VULNERABILITY_MANAGEMENT.md` §2.3 for the TLS requirement on service tokens.

To restrict access:

* Put a reverse proxy on the same host. With compose, change the published port to `127.0.0.1:${APP_PORT:-3000}:3000` (the
  app inside the container must keep listening on `0.0.0.0`, or Docker cannot forward the published port to it). For a
  source install, set `APP_BIND_ADDRESS=127.0.0.1`.
* Use the host firewall to limit which networks can reach `APP_PORT`.
* Reach the app only over a VPN.
* With a TLS proxy, set `TRUST_PROXY` to the proxy's address and have the proxy send `X-Forwarded-Proto: https`, so the
  session cookie is marked `Secure` (and service-token creation is allowed).
* Set `REQUIRE_TLS=true` (needs `TRUST_PROXY`) so the app itself refuses plain-HTTP requests: 403 `tls_required` on `/api`,
  a 301 to `https://` for pages, and `GET /api/v1/health` stays open for the container health check. The server also logs a
  `[Startup]` warning when it listens on all interfaces in production without `TRUST_PROXY`.

The database and the other internal services are never exposed to the network: PostgreSQL is published on `127.0.0.1`
only (`${DB_PORT:-5432}`), and Ollama (the optional `ai` profile) publishes no port and is reachable only on the internal
Docker network.

**Multi-factor authentication (NIST SP 800-171 3.5.3).** The app enforces a TOTP second factor according to `MFA_REQUIRED` (on for
everyone by default); see "Multi-factor authentication" below. The app must **not** be configured to trust an identity header from a
proxy: if the port is reachable without the proxy, that would let anyone sign in as anyone.

## Multi-factor authentication

The app has its own second factor, so NIST SP 800-171 3.5.3 no longer depends on an external control (a VPN that enforces
MFA is still good practice for network access, see "Network exposure"). **It is on by default.**

**What it is.** TOTP (RFC 6238: 6 digits, 30 seconds, SHA-1) with any authenticator app. At enrolment the server shows an
`otpauth://` URI and the secret as text (there is no QR image: type or paste the secret, or open the URI on a phone) and the
person confirms with a first code. They then get **8 single-use recovery codes, shown once** (format `XXXXX-XXXXX`, letters
and digits without the easily confused `I`, `L`, `O`, `U`); save them somewhere other than the phone. Signing in is two steps:
the password, then a code from the app (or a recovery code). The second step is only reachable with the short-lived proof that
the password step succeeded; the proof works once.

**`MFA_REQUIRED`** (environment variable; read on every sign-in):

| Value | Who must hold a second factor |
| --- | --- |
| `all` (default, also when empty) | every local account |
| `privileged` | platform administrators (`PLATFORM_ADMIN_EMAILS` and the first administrator), tenant owners (`TENANT_OWNER`), tenant admins (`TENANT_ADMIN`) and MSP administrators (`MSP_ADMIN`) |
| `off` | nobody is required to. Anyone who has already enrolled is still asked for a code at sign-in |

Any other value stops the server at startup. With `off` outside development or test (`NODE_ENV` unset counts as
production) the server logs a warning at startup, because 3.5.3 is then not met by the application.

**Staged rollout (the operator's job; the server does not stage it for you).** Set `MFA_REQUIRED=privileged`, restart, let
the administrators and tenant owners enrol, then remove the variable (or set `all`) and restart. Whenever a person is
required to hold a factor and has none, they are asked to enrol **at their next sign-in** (no grace period): the password
step is followed by the enrolment screen, and no session is issued until the first code is confirmed. All sessions signed
before the upgrade that introduced this feature end at the upgrade (sessions are now signed with a derived key), so
everyone signs in again.

**First administrator and invitations.** The first-time setup wizard enrols the first administrator inline (a platform
administrator is always privileged), unless `MFA_REQUIRED=off`: the wizard returns the enrolment step instead of a session
and continues once the first code is confirmed. A person who registers through an invitation is asked to enrol straight away
when `MFA_REQUIRED` requires it for them (always under `all`; under `privileged` when the invited role is `TENANT_OWNER`,
`TENANT_ADMIN` or `MSP_ADMIN`).

**Lockout.** A wrong or replayed code counts like a wrong password: five consecutive failures lock the account for 15
minutes (the same counter as password failures). The password step no longer resets that counter on success when a second
step follows; the counter is reset when the whole sign-in completes. The same five-failure lock also applies, in memory, to
any address typed at the sign-in form whether or not an account exists, so the 429 reveals nothing about which accounts exist
(that state is per process and is lost on restart; the stored lock on real accounts is not). Each sign-in uses two requests
of the 20 per minute per IP address allowed. Behind a reverse proxy, set `TRUST_PROXY` to the proxy's address: with it unset,
people share the proxy's address, and the server logs one `[Proxy]` warning when it sees a forwarded request. Failed sign-in
log lines name the account by a keyed reference (an HMAC under a key derived from `LOCAL_AUTH_SECRET`), never by its address.

**Forced password change (`must_change_password`, NIST 3.5.9).** A password typed by an operator is temporary. Accounts created with
`npm run auth:create-user` and accounts whose password a platform administrator reset have `must_change_password` set. Until they change it,
their session can only call the password-change endpoint (every other request answers 403 `password_change_required`); a
successful change clears the flag and issues a new session. The change asks for the current password and, when a factor is
enrolled, a current code.

**Password reuse (`PASSWORD_HISTORY_DEPTH`, NIST SP 800-171 3.5.8).** A new password must differ from the current one and
from the last N passwords (default 5, allowed 0 to 24; any other value stops the server at startup). A reused value answers
400 `password_reused` and does not count toward the lockout; the two-step code sent with the request is not spent. Only
bcrypt hashes are kept, in `local_user_password_history`, which is removed with the account. Temporary passwords (an
administrator's reset, `auth:create-user`) are deliberately neither checked against nor recorded in the history (decision
record, issue #171): checking an administrator's temporary password against the person's history would tell the
administrator which values the person has used; recording it would let repeated resets push the person's real passwords
out of the N-deep window; and the person must replace a temporary password at the next sign-in (`must_change_password`,
above), and that new password is checked against the full history. The person's own pre-reset password is recorded.
History starts empty after the upgrade that adds this. Lowering N trims at the next change;
raising it does not bring trimmed entries back. A change costs up to N bcrypt comparisons.

**Password hashing cost (`LOCAL_AUTH_BCRYPT_COST`).** The bcrypt cost for new password hashes: a whole number from 4 to 15,
default 12. Any other value is ignored without a message and 12 is used. Each step up doubles the time a sign-in or password
change takes. Existing hashes keep the cost they were made with until the password changes. Leave it unset: a value below 12
weakens stored passwords. The compose file does not pass it to the container, so it applies to source installs only.

**Browser sessions (cookie).** The session is an HttpOnly cookie `pbc_session` (SameSite=Strict, Path=/api, lifetime = the
session's, 8 h by default) that page script cannot read and that is never kept in browser storage; the page keeps only a
random session reference. `Secure` is set when the request is HTTPS: TLS at the proxy with `TRUST_PROXY` naming the proxy and
the proxy sending `X-Forwarded-Proto: https`; a plain-HTTP LAN install gets a non-Secure cookie. Cookie requests must carry the
`X-PBC-Session` header whose value is the session reference returned at sign-in (a request whose header names another
session than the cookie's answers 401 `session_mismatch`), and a cross-site request (`Sec-Fetch-Site`) is refused with 403
`csrf_rejected`. Where the browser omits `Sec-Fetch-Site` (plain HTTP on anything but localhost), `Origin` must match the
request's host and port: a reverse proxy must pass the original `Host` including a non-default port (nginx `$http_host`;
`$host` drops the port), or send `X-Forwarded-Host` from a `TRUST_PROXY` address. Sign-out
(`POST /api/v1/auth/logout`) clears the cookie. `Authorization: Bearer` still works for scripts; scanners use VM service tokens.
The API sends no CORS headers (same-origin only). Browsers signed in before this release are signed out once at the upgrade.

**Session-ended reasons.** A 401 from the session check carries `reason`: `session_missing` (no session cookie and no bearer), `session_invalid`
(a token the server cannot trust), `session_expired` (an authentic token past its expiry) or `session_revoked` (an authentic
token whose account is gone or disabled, or whose sessions were ended by a password change, an MFA reset or an administrator
action; the three are not told apart) or `session_mismatch` (an authentic cookie, but the tab's `X-PBC-Session` reference
belongs to another session: another tab replaced the browser's one cookie and this tab had not yet noticed). The app's
sign-in message follows the reason. Two reasons never come from the server: the app uses `signed_out_elsewhere` (another
tab of the same browser signed out) and `switched_elsewhere` (another tab signed in as a different account, replacing the
browser's one session cookie). For these two and for `session_mismatch` the tab shows the sign-in screen without sending a
logout request, so the other tab's session is untouched.

**Platform administrator account actions** (Administration console, `/api/v1/platform/users`, platform administrators only):
*reset password* (sets a temporary password, removes the person's second factor and recovery codes, ends their sessions,
clears a lockout, and forces a change at their next sign-in), *reset MFA* (removes the factor and recovery codes, ends their
sessions; they enrol again at their next sign-in if required), *disable* (blocks sign-in, ends their sessions, removes the
factor) and *enable* (allows sign-in again and clears a lockout; the factor is not restored). **An administrator cannot do
any of these to their own account** (409); their own password change goes through the account settings. Each action logs the
actor's and the target's email address. Each action also needs a fresh code from the administrator's own authenticator
(`code` in the body; recovery codes are not accepted), and a code works once: a wrong or replayed code is 403 `invalid_code`
and counts toward the administrator's lockout, a missing one is 400 `code_required`. An administrator with no factor is
refused (409 `mfa_not_enrolled`) whatever `MFA_REQUIRED` says and must enrol first; `npm run auth:reset-mfa` remains the
break-glass path. A refused code is logged with the keyed account reference only.

**Lost authenticator and lost recovery codes.** Another platform administrator resets the person's MFA (or their password,
which also removes the factor) in the console. For the **last remaining platform administrator** nobody else can do that, so
use the command line at the server's keyboard, with the same `DATABASE_URL` / `DB_*` as the server:

```bash
npm run auth:reset-mfa -- you@example.mil
```

It removes the factor and recovery codes, ends the person's sessions and clears a lockout; they enrol again at the next
sign-in. (It needs PostgreSQL; it refuses `DB_MODE=memory`.) Someone who still holds recovery codes can sign in with one
instead of a code, and a signed-in person can replace their recovery codes with 8 new ones (`POST /api/v1/auth/mfa/recovery-codes`, which needs a fresh app code).

**Secrets and rotation.** Three keys are derived (HKDF-SHA256) with different labels, so none can be used in place of
another: the **session signing** key (from `LOCAL_AUTH_SECRET`), the **TOTP secret encryption** key (AES-256-GCM, bound to the
account row) and the **recovery-code pepper** (a keyed hash, so a stolen database cannot be brute-forced). The last two come
from `MFA_ENCRYPTION_KEY` when it is set (optional, 32 or more random characters, for example `openssl rand -hex 32`) and
from `LOCAL_AUTH_SECRET` otherwise. Plain secrets and recovery codes are never stored or logged.

* **Case A: `MFA_ENCRYPTION_KEY` not set, `LOCAL_AUTH_SECRET` rotated.** Everyone is signed out **and every enrolled factor and
  recovery code becomes unreadable**. At the second step the server answers 503 `mfa_unavailable` (it never falls back to a
  password-only session) until each person's factor is removed with `npm run auth:reset-mfa -- <email>` (or by an
  administrator in the console) and they enrol again.
* **Case B: `MFA_ENCRYPTION_KEY` set, `LOCAL_AUTH_SECRET` rotated.** Everyone is signed out, and the factors survive.
  Set `MFA_ENCRYPTION_KEY` before enrolling people if you expect to rotate the session secret.
* **Rotating `MFA_ENCRYPTION_KEY`** (or setting it on an installation that already has enrolments, or removing it) **always
  destroys the enrolled factors**, as in case A: reset each one with the same command.

**Sessions end immediately.** Every authenticated request checks the account in the database: disabling an account, a
password change, an MFA reset or an administrator password reset ends that person's sessions on their next request (this
costs one extra primary-key lookup per request; if the database is unavailable the answer is 503, not a sign-out).

## Sessions: idle timeout, sign-out and account events

**Idle timeout (AC.L2-3.1.10, 3.1.11).** `SESSION_IDLE_MINUTES` (default 15, whole minutes from 0 to 1440, `0` disables it; an
unusable value stops the server at startup, and `0` in production logs a warning) ends a session that made no request for that
long. The next request answers 401 `session_idle` and clears the cookie; the person signs in again. Every signed-in session has a
row in `local_sessions` (keyed by the random session id, never the token). The last-seen time is kept in memory and written to the
database at most once a minute per session, so a busy client costs one small UPDATE a minute.

**Sign-out revokes the session.** `POST /api/v1/auth/logout` marks the session revoked on the server, so a copy of the cookie or
token is dead at once, not only in the browser. Other sessions of the same account are untouched. A role raised mid-session (a
viewer made a tenant owner, an invitation accepted) also ends a password-only session when a second factor is now required
(401 `mfa_required`); the person signs in again and enrols. Someone who enrols through their open session gets a replacement session
(new session reference) that already holds the second factor.

**Upgrading needs no sign-in.** A valid token with no session row (issued before the upgrade) is adopted on its first request and
counted as active at that moment.

**One instance.** The in-memory last-seen time and the write throttle are per process: the supported deployment is one app
container. Revocation is immediate on any number of instances because it is read from the database on every request.

**The browser lock.** After the same idle period the screen locks (an opaque overlay, and the server session is revoked); unlocking
is a fresh password (and code) sign-in. The page's text stays in the DOM behind the overlay, as in any single-page lock screen: it
protects an unattended screen, not someone with the browser's developer tools.

**Dormant accounts (IA.L2-3.5.6).** `ACCOUNT_DORMANT_DAYS` (default 90, whole days from 0 to 3650, `0` turns it off; an unusable
value stops the server at startup, and `0` in production logs a warning) disables an account that has had no completed sign-in for
that long. The time is measured from the last completed sign-in, or from the account's creation or last restore if it never
signed in. A daily sweep disables the dormant accounts, and a sign-in with the right password to a dormant account is refused
and disables it on the spot (the answer is the same as for a wrong password). A disable for inactivity ends the account's
sessions but keeps its second factor. The last enabled platform administrator is never disabled this way. A platform
administrator restores any account with Enable in the administration console; a Tenant Owner or MSP Admin can restore a
dormant member whose role they manage, with their own authenticator code, if the person was already a member when the account
went dormant. The break-glass, run at the server's keyboard, is `npm run auth:enable-user -- <email>`. After the upgrade every
existing account gets a full period first, so nobody is disabled by the upgrade itself. The measure is the last sign-in, not
the last activity: with a very long `LOCAL_AUTH_TOKEN_TTL_SECONDS` a person who stays signed in can look inactive. This release
adds columns to `local_users` at startup (`disabled_reason`, `disabled_at`, `dormancy_reset_at`); no rows are rewritten.

**Account events.** Password changes and resets, second-factor enrolment, regeneration and reset, disable and enable, role
changes, member removal, sign-out and refused step-ups are recorded in `local_account_events`: who (an id or a kind, never a name
or an email), what (a closed list of actions), when, and ids and codes as details. A platform administrator reads them with
`GET /api/v1/platform/account-events?limit=<1..200>&before=<id>` (newest first; also listed in the administration console). A database
trigger refuses UPDATE, DELETE and TRUNCATE for the application role (only the retention sweep may delete), and a CHECK refuses an
`@` in the details. The table owner can still drop the trigger: it guards against application bugs, not a compromised database role.
Events are deleted after `ACCOUNT_EVENT_RETENTION_DAYS` (default 1095, `0` keeps everything; see "Assessment history retention").

## Host paths (Docker Compose)

The compose file keeps every host-specific location in a variable, so the same file runs on a laptop and on Unraid. The
defaults are a named volume (database, Ollama models) or the repository folder (evidence, init scripts); the Unraid
installation sets these in the `.env` next to `docker-compose.yml`:

| Variable | Unraid value | Default |
| --- | --- | --- |
| `DB_DATA_DIR` | `/mnt/cache/appdata/singularity/postgres` | named volume `postgres_data` |
| `EVIDENCE_DIR` | `/mnt/cache/appdata/singularity/evidence` | `./data/evidence` |
| `OLLAMA_MODELS_DIR` | `/mnt/user/appdata/singularity/ollama-models` | named volume `ollama-models` |
| `INITDB_DIR` | `/mnt/user/appdata/singularity/docker/postgres` | `./docker/postgres` (the repository copy) |

Changing `DB_DATA_DIR` on an existing installation points PostgreSQL at a different (empty) directory: the init script runs
again there and the old data stays where it was.

The app container runs as the unprivileged uid 1000 (#146), so `EVIDENCE_DIR` must belong to that user. Before the first
start: `mkdir -p "$EVIDENCE_DIR" && sudo chown 1000:1000 "$EVIDENCE_DIR" && chmod 700 "$EVIDENCE_DIR"`. If the directory is
missing, Docker creates it as root and the app refuses to start (the log says the evidence directory is not readable and
writable). Unraid appdata is usually owned by `99:100`, so it needs the chown too.

The Unraid installation also runs `OLLAMA_MODEL=llama3.2:3b` with
`OLLAMA_NUM_CTX=4096` (the model the CMMC import is tuned for), set the same way.

## Assessment history retention

Every control and objective write leaves a history row (who, when, the SHA-256 of the notes, never their text). A daily
sweep inside the app deletes rows older than `ASSESSMENT_EVENT_RETENTION_DAYS`:

* unset: 1095 days (three years: a Level 2 certificate runs three years and the next assessment may look back across the cycle);
* `0`: keep everything;
* 1 to 364: accepted, with a startup warning that an assessment may look back further;
* anything else: nothing is deleted and the startup log says so.

The account event log (see "Sessions: idle timeout, sign-out and account events") follows the same rules with
`ACCOUNT_EVENT_RETENTION_DAYS`: unset 1095, `0` keeps everything, 1 to 364 warns, anything else keeps everything. Expired session
rows are swept daily as well.

The first sweep runs ten minutes after start, then daily; its log lines carry counts only. To see what a sweep would
delete, or to run one by hand:

```bash
docker exec singularity-app npm run db:prune-assessment-events -- --dry-run
```

(`--days N` overrides the setting for that run; `--tenant <id>` limits it.) The first start after the upgrade that adds this
builds two indexes on the history tables; on a large history that takes a moment and holds up writes while it runs.

The daily sweep lists the programs that exist, so it never removes the history of a program that has since been deleted
(the history deliberately outlives its program). To remove that too, run this in a quiet window after a backup, first as a
dry run and then without `--dry-run`:

```bash
docker exec singularity-app npm run db:prune-assessment-events -- --include-deleted-programs --dry-run
```

The flag runs the normal sweep and then this extra pass, with the same `--days`, `--tenant` and `--dry-run`. Finding those
events briefly locks the two history tables (it gives up after 5 seconds and reports the error code), and the output is
counts only.

## Releases

A release is an annotated SemVer tag `vX.Y.Z` on a commit that is already on `main` and whose `package.json` `version` is
`X.Y.Z`. The release pull request bumps `package.json` and the `docker-compose.yml` default (`IMAGE_TAG`) together; a test
enforces that they match. Versions below `1.0.0` are pre-release builds for evaluation; `v1.0.0` is reserved for go-live
(docs/GO_LIVE_CHECKLIST.md). After the merge:

```bash
git tag -a vX.Y.Z <merge commit> -m "vX.Y.Z" && git push origin vX.Y.Z
```

The publish workflow reruns CI, refuses a tag that does not match `package.json` or is not on `main`, and publishes
`vX.Y.Z`, `vX.Y` and `vX` to `ghcr.io/erickson-devin/pbc-grc`. The run summary lists the image digest. `sha-<commit>` and
`latest` keep following `main` and are for testing only: nothing shipped references them.

Before it pushes, the publish workflow builds the image once locally and starts it against a throwaway PostgreSQL 16 (as
the application role), waits for `GET /api/v1/health` to report `"database":"connected"` with the expected `version` and
`buildCommit`, runs `db:verify-rls` inside the image, and only then pushes (#156). CI also runs the live PostgreSQL scripts
in a separate job (#159). The `postgres` digest used by those workflows is pinned equal to the compose digest: refresh
both together in the same pull request.

Each image carries the product licence at `/app/LICENSE` (proprietary: use only under the customer agreement) and the
third-party notices at `/app/THIRD_PARTY_NOTICES.txt`, generated during the build from the image's own packages; read them
with `docker run --rm --entrypoint cat ghcr.io/erickson-devin/pbc-grc:vX.Y.Z /app/THIRD_PARTY_NOTICES.txt`. The build fails
if a dependency's licence is not on the allow list in `scripts/generateThirdPartyNotices.ts`.

For a host without internet access, `scripts/build-offline-bundle.sh` turns a release into a bundle for a flash
drive and `offline-load.sh` loads it: see `docs/OFFLINE_INSTALL.md`.

Operators set `IMAGE_TAG=vX.Y.Z` in `.env` (or `vX.Y.Z@sha256:<digest>` for an immutable pin). To verify an image:
`docker buildx imagetools inspect ghcr.io/erickson-devin/pbc-grc:vX.Y.Z` shows its digest before a pull, and after a pull
`docker image inspect --format '{{index .RepoDigests 0}}' ghcr.io/erickson-devin/pbc-grc:vX.Y.Z` shows it; once running,
`GET /api/v1/health` reports `version` (from `package.json`) and `buildCommit`.

The Dockerfile base image (`node:22-alpine`), the compose database image (`postgres:16-alpine`), the optional Ollama image
(`ollama/ollama`, the `ai` profile; `OLLAMA_IMAGE_TAG` overrides it) and the CI actions are
pinned by digest or commit. Dependabot (`.github/dependabot.yml`) opens a pull request when a newer one exists; a pin
changes only in a reviewed pull request. Dependabot is told to skip major versions of `node`, `postgres` and `ollama/ollama`:
the platform is tested on Node 22 LTS and PostgreSQL 16 (`tests/onPremOnly.test.ts` pins both), and a PostgreSQL major
needs `pg_upgrade` of the data volume, so those are planned releases. Merging a bot PR that moves a major fails CI on `main`.
Dependabot also watches the npm packages: one grouped pull request a week for the updates inside the ranges `package.json`
already allows, and never a new major version of any package (a major is planned work). The CMMC import is tuned for the `llama3.2:3b` model, not for a server version:
change the Ollama pin only in a reviewed pull request and run an SSP import before relying on it.

## Upgrading to a new release (no wipe)

A release never needs the database wiped. At startup the server applies its schema in place (`CREATE ... IF NOT EXISTS`,
`ADD COLUMN IF NOT EXISTS`, constraints dropped and re-added), and data that predates a feature is adopted on first use (for
example, each tenant's existing rows move into the tenant's default program the first time the tenant is used). A tenant that has
no program yet is not given one: the first program it creates becomes the organization default, and each user may pick a personal
default (`user_program_defaults`, created at boot like the other tables). If a release seems to need a wipe, that is a bug:
report it instead.

The release that moves SSP details to the server (issue #84) adds the table `program_ssp_metadata` and the column
`tenants.stack_profile` the same way, idempotently at boot, with their constraints dropped and re-added; nothing is migrated by
the server itself. Each browser sends the SSP details, boundary text and stack profile it holds once, the first time an owner or
MSP administrator opens the organization after the upgrade.

The stack profile of a program (issue #230) is the column `programs.stack_profile` (JSONB, null by default), added the same way with
`programs_stack_profile_check` (the same keys and 16 384-byte limit as the tenant's). Nothing is copied from the tenant at boot (row
security hides the rows from the boot session): a program with no profile of its own falls back to the tenant's, and the program's
own is set from the application.

Once a table has no row without a program, startup also finalizes its `program_id` column (the NOT VALID check is validated,
the column becomes NOT NULL and the check is dropped). This never blocks the boot: if a table still has rows that no tenant has
adopted yet, startup logs a warning such as `evidence_metadata: rows without a program remain; program_id stays nullable until
every tenant is backfilled` and tries again at the next start. Tenants that are used adopt their rows on their own. To finish
the job for tenants that nobody uses, take a backup (step 1 below), pick a quiet window (the discovery briefly locks the six
tables) and run the operator script, `--dry-run` first:

```bash
docker exec singularity-app npm run db:backfill-program-ids -- --all --dry-run
docker exec singularity-app npm run db:backfill-program-ids -- --all
```

It prints table names, tenant ids and row counts only, and exits 0 once `program_id` is NOT NULL on all six tables. You can
also name tenants instead of `--all`. A tenant whose `tenant_id` has no tenant record is listed too and gets a default program
like any other (this operator backfill is the one place a default program is still created for a tenant that has none).

The unused `ssp_documents` table is dropped at startup when it is empty; a table that still holds rows is kept and logs a
warning (`ssp_documents still holds rows and was not dropped`).

### Upgrading from 0.4.0 to 0.5.0

Take the backup in step 1 below first. The schema changes apply themselves at startup; what follows is what people will see
afterwards, and it is all intended.

* **CMMC objectives follow the DoD assessment guides (v2.13).** The first time each CMMC program is opened, objective answers
  that were Met or Not applicable on an objective whose wording changed are set to In progress, and a control that was Met
  with such answers is rolled down. Narratives and evidence are kept and each change is in the history. Met counts and the
  SPRS score can drop. The control matrix shows a notice with the list ("The assessment objectives were updated ..."). An
  archived program is left alone until it is unarchived.
* **Met needs its objectives.** A CMMC control can be recorded as Met only when every objective is Met or Not applicable; the
  API answers 409 `objectives_not_met` otherwise. Controls already recorded as Met with open objectives are not changed: the
  control matrix lists them ("Met controls with open objectives") until someone answers the objectives or sets the control
  to its objectives' status. Until then they still count as Met in the scores and the SSP.
* **Control ids are shown as the guides write them** (`AC.L2-3.1.1`, `AC.L1-b.1.i`). Stored ids, saved answers, evidence and
  history are unchanged, and a search accepts either form.
* **Vulnerability POA&M items.** The first scan processed after the upgrade completes every item whose vulnerability a scan
  has since confirmed fixed, in one go. If the vulnerability target is not the organization default program, that scan also
  creates an item there for every finding already past its deadline (before, those were dropped without a trace).
* **The SSP prints objective narratives** after the control-level statement for CMMC controls, so an SSP exported after the
  upgrade can be longer than one exported before it from the same answers.
* **No going back without the backup.** 0.5.0 replaces the unique index on `vm_poam_items` (one automatic item per finding)
  with one per finding episode and program, and adds columns and the table `vm_poam_item_events`. A 0.4.0 image re-creates
  the old index at startup, which fails as soon as one finding has two items, so it may not start on the upgraded database.
  Roll back as in step 4: restore the dump, then set `IMAGE_TAG` back.

No environment variable is added or changed, and the image and database versions are the same as in 0.4.0.

### Upgrading from 0.5.0 to 0.6.0

Take the backup in step 1 below first. The schema change applies itself at startup; what follows is what people will see
afterwards, and it is all intended.

* **A new role, Admin (`TENANT_ADMIN`).** An Admin can do all compliance work (controls, objectives, evidence, SSP details,
  assets, SSP imports, vulnerability data), create, edit and archive programs, invite and manage Assessors and Viewers, and
  create and revoke scanner service tokens. An Admin cannot grant, change or remove an Owner or another Admin, and cannot
  delete a program: those need a Tenant Owner or an MSP Admin. Under `MFA_REQUIRED=privileged` an Admin is required to hold a
  second factor, like an Owner.
* **Existing members keep their roles.** Nothing is changed for any current Owner, MSP Admin, Assessor or Viewer. To give a
  teammate write access after the upgrade, invite them as Admin, or change an existing member's role in Team settings.
* **The last Tenant Owner can no longer be demoted.** Removing the last Owner was already refused; changing their role to
  another one is now refused too (409). Promote another member to Owner first.
* **The schema change.** The role check on `tenant_invitations` is dropped and added again at startup so that it accepts
  Admin invitations, and the role check on `tenant_users` now includes `TENANT_ADMIN`. No rows are changed.
* **No going back without the backup.** An older image re-creates the four-role check on `tenant_users` at startup, which fails
  as soon as one member holds Admin, so it will not start on that database. Roll back as in step 4: restore the dump, then
  set `IMAGE_TAG` back. Or, before rolling back, change every Admin to another role and revoke the pending Admin invitations.

* **Control history.** Once a control history event with the source `objective-rollup` exists (issue #307), an older image will
  not start on that database, because it re-creates a narrower check on the source column.
* **Account event log.** It now accepts `vm_token_created` and `vm_token_revoked` (issue #214), and `membership_updated`,
  `announcement_posted` and `announcement_withdrawn` (issues #258, #260). The three new codes are a one-way widening of the
  check: an older image still starts but shows such rows as unrecognised, and the check cannot be narrowed again.
* **Member access expiry, affiliation, US person flag and primary contact (issues #258, #259).** `tenant_users` gains the
  columns `access_expires_on` (a date), `affiliation`, `us_person`, `us_person_recorded_by`, `us_person_recorded_at` and
  `is_primary_contact`, two value checks and a unique index that allows one primary contact per tenant. No rows are changed:
  every member starts with no expiry, no affiliation, no US person flag and no primary contact. An older image ignores the
  columns and the index and still starts, so this part can be rolled back (the account event codes above cannot).
  * An access expiry is a calendar date and lasts until the end of that day in UTC. After it the member is refused on every
    request (403, reason `membership_expired`) and the tenant is left out of their tenant list; the account, its sessions and
    its other tenants are not affected, and an Owner or Admin can lift the expiry again. Owners and MSP Admins never carry an
    expiry (promoting a member clears it). A malformed stored date counts as expired. Run the server and the database with a
    correct clock: the date is compared with the server's UTC time.
  * The US person flag is recorded by an Owner only and never by the person it describes. Account events record that it
    changed, never its value. It is visible to Owners, Admins and MSP Admins only.
* **Announcements and read state (issue #260).** Two global tables (no tenant column, no row security) are created at startup:
  `platform_announcements` (short plain-text messages a platform administrator posts to every user) and `user_notice_reads`
  (which release notes and announcements each account has read; it goes with the account). An older image ignores both
  tables. The release notes ship inside the image and are shown without any network call. Announcements are shown to every
  user of every organization on the server, so they must never hold CUI.
* **Dormant accounts.** `local_users` gains three columns at startup (see "Sessions: idle timeout, sign-out and account events").
  Accounts with no sign-in for 90 days are disabled from the first daily sweep after their grace period; set
  `ACCOUNT_DORMANT_DAYS` before upgrading if your policy differs.

* **POA&M dates, owners, resources and milestones (issues #304, #305).** This release adds two tables, `control_poam_entries`
  (what a person records for a control in a program: owner, scheduled completion, required resources, plan, milestones) and
  `control_poam_events` (its history: changed flags, lengths, counts and digests, never the text), and columns on existing
  tables: `vm_poam_items.milestones` and `vm_poam_items.item_number`, and four milestone columns on `vm_poam_item_events`.
  Both new tables follow the program row-level-security pattern; the database role needs nothing new. Nothing is lost or
  rewritten: no existing value is changed, apart from the numbering below.
* **Vulnerability item numbers.** Each vulnerability POA&M item now has a stored number, per program. At the first start after
  the upgrade the existing items are numbered once, oldest first (this briefly lifts and restores row security on
  `vm_poam_items` inside one statement, like the earlier one-time data fixes; the item timestamps are not touched). In the
  exports, the weakness id `POAM-VM-001` was the item's position among the open items; it is now `POAM-VM-` and the stored
  number, so completing an item no longer renumbers the later ones. After the upgrade the ids in an export can therefore differ
  once from the ids of an earlier export. An item an older image created has no number yet and is numbered after the stored
  ones in the export until a newer image numbers it.
* **An older image still starts and runs** on the upgraded database. The new columns are nullable or have a default
  (`milestones` defaults to `[]`, `item_number` to `NULL`), the new checks apply to the new columns only (no existing check
  is widened or dropped), an older image reads items with `SELECT p.*` and ignores the extra columns, and it inserts items
  without them. It does not show the new fields (its exports print "Not recorded" for the date, owner, resources and
  milestones of a control) and the items it creates stay unnumbered. Nothing in this change is one-way.
* **The fields live on the server only.** An organization stored only in the browser does not get them; its exports keep
  printing "Not recorded". The offboarding handover package fails (it does not print "Not recorded" for fields that exist)
  when a program's fields cannot be read.

One environment variable is added: `ACCOUNT_DORMANT_DAYS` (empty means the default, 90).

* **Vulnerability remediation policy and risk decisions (issue #268).** This release adds four tables: `vm_remediation_policy` (one row per
  organization: the deadline in days for each severity, the warn-only severities, a grace period), `vm_remediation_policy_events` (its history: the old
  and new numbers, who, how many due dates changed), `vm_finding_decisions` (a request to accept a risk or mark a finding as a false positive, with its
  justification, which can be CUI) and `vm_finding_decision_events` (who approved, rejected, withdrew or revoked it). All four follow the tenant
  row-level-security pattern and the three history tables are append-only (updates are refused; the database role needs nothing new). Nothing existing is
  changed or rewritten: no table, no CHECK and no list of an earlier release is altered. The first save of a policy recomputes the due dates of the
  organization's open findings in one transaction; resolved findings keep theirs.
* **What changes on the day you upgrade, before anyone saves a policy.** An organization with no saved policy uses the defaults the environment gives
  (`VM_SLA_DAYS_*`, `VM_WARN_ONLY_SEVERITIES`, `VM_GRACE_DAYS`), and the default has **Medium and Low as warn-only**:
  * **Overdue Medium and Low findings no longer get an automatic POA&M draft.** They are warnings on the new Vulnerability Remediation screen. Set
    `VM_WARN_ONLY_SEVERITIES=none` before the upgrade to keep drafting an item for every overdue finding, as before.
  * **POA&M items that already exist stay exactly as they are**, including the drafts of overdue Medium and Low findings from earlier runs: nothing is
    closed, deleted or edited by the upgrade, and the POA&M list shows that the current policy no longer requires such an item.
  * **An overdue High finding now fails the snapshot criterion.** The snapshot's third criterion was "no overdue Critical or known exploited finding"; it
    is now `noRemediationGap` ("no remediation gap"), and a High is a gap once overdue. The first snapshot after the upgrade (the report is version 2)
    can therefore read "not met" where the last one read "met". Its suggestion for `RA.L2-3.11.3` and `SI.L1-3.14.1` follows the same rule (a suggestion
    only: no control status is changed). The control notes block now ends `remediation gaps: n | warnings: m | suggested: ...` where it used to say
    `overdue CRITICAL/KEV: n`; text a person wrote outside the block is untouched.
  * An organization that never opens the new screen keeps working: the defaults above apply until an owner-level member (Tenant Owner, MSP Admin) saves a
    policy there.
* **Risk decisions need two people.** A decision is requested by a write role, and only another owner-level member (never the requester, even in an
  organization with a single owner) can approve it. Approving one never changes a POA&M item or a control status.
* **An older image still starts and runs** on the upgraded database: it ignores the four tables. It goes back to the environment deadlines, drafts a POA&M
  item for every overdue finding (warn-only and accepted ones included), and its snapshot goes back to the old criterion. It never deletes a row of these
  tables. After upgrading again the policy and the decisions are intact; due dates it wrote are corrected at the next scan of each finding or the next save
  of the policy, and the drafts it created stay. **Nothing in this change is one-way.**
* **The policy and the decisions live on the server only.** An organization stored only in the browser has neither.
* **SPRS goal, teams and responsibilities (issues #252, #253).** This release adds one nullable column, `programs.sprs_goal` (the SPRS score a CMMC Level 2
  program aims for, from -203 to 110; empty shows the default, 110), and three tables: `tenant_teams` and `tenant_team_members` (named groups of members,
  per organization) and `program_assignments` (who is responsible for a control, an objective or an SSP section of a program: a person or a team, as an
  owner, or for a signable SSP section as a reviewer). The two team tables follow the tenant row-level-security pattern, `program_assignments` the program
  one (the same as the other per-program tables). The column is added with `ADD COLUMN IF NOT EXISTS` and carries its range and CMMC Level 2 check inline, so
  the check is created once with the column and never dropped and re-added at start. The history goes to tables that already exist: a change of the goal and
  of an assignment is a row of `program_inventory_events` (actions `sprs_goal_changed` and `assignment_changed`, ids and numbers only), a team change one of
  `inventory_events` with the entity kind `team` (its name and description as a SHA-256 and a length, never the text). Both history tables take any action or
  kind that matches their pattern check, so **no existing check, list or table is widened or rewritten**.
* **An older image still starts and runs** on the upgraded database: it ignores the column and the three tables. It lists the new history rows as actions
  it does not recognise, and it never deletes a row of these tables. A member who leaves, or a team that is removed, keeps its assignments (they show as "no
  longer a member" or "team removed"); deleting a program removes its assignments, and deleting a team that still has assignments is refused unless the
  owner forces it. **Nothing in this change is one-way.** An assignment is a label: it grants no access, and the sign-off of an SSP section is unchanged.
* **Program summary and global search add no table.** The program summary (the journey bar and the dashboard) reads existing data and returns counts and
  dates only. The global search takes its text in the request body (never in a URL), runs a case-insensitive substring match (`ILIKE`, no database extension
  is needed), is limited to 60 searches a minute per user, is never cached and never logs the text searched for or a snippet of what was found.

Two environment variables are added: `VM_WARN_ONLY_SEVERITIES` (empty means the default, `MEDIUM,LOW`; `none` means no severity is warn-only) and
`VM_GRACE_DAYS` (empty means 0). They are only the defaults of an organization that has not saved a policy; `docker-compose.yml` passes both through.

* **SSP details and section sign-off (issues #238, #241, #242, #246).** Two new tables, both following the program row-level-security pattern:
  `program_ssp_profile` (the structured SSP fields of a program: categorization, system identifier, roles, maintenance) and `program_ssp_section_reviews`
  (who reviewed and signed off a section; append-only). The profile may be CUI: it is never logged and its history holds digests only. An older image
  ignores both tables. **Nothing in this change is one-way.**
* **Tools, vendors and data registers (issues #239, #247, #248, #249).** Ten new tables: `inventory_vendors`, `inventory_tools` and `inventory_events`
  (per organization), and `program_tools`, `program_tool_controls`, `program_data_inventory`, `program_cui_categories`, `program_cui_category_tools`,
  `program_vendor_documents` and `program_inventory_events` (per program). Every check is inline with its table, so nothing is dropped and re-added at
  start. Names, missions, services and notes may be CUI: they are never logged and the two history tables hold digests. An older image ignores all ten.
  **Nothing in this change is one-way.**
* **Document register and expected documents (issues #240, #250).** Five new tables: `governance_documents` (per organization: one policy serves every
  program and is approved once) and `program_governance_documents`, `program_document_controls`, `program_document_attachments` and
  `program_document_expectations` (per program). No existing table, check or list is changed, and an older image ignores them. **Nothing in this change
  is one-way.**
* **NIST SP 800-171 Rev. 3 (issue #255). This part is one-way once it is used.** The check `programs_framework_check` is re-created at every start from
  the list the image ships, and from this release that list includes `NIST_800_171_R3`. As soon as one program uses Rev. 3, an older image fails to
  re-create its narrower check and does not start on that database. Roll back as in step 4 (restore the dump, then set `IMAGE_TAG` back), or delete every
  Rev. 3 program before rolling back. An install with no Rev. 3 program is not affected. The framework is offered to an organization only after a platform
  administrator enables it there. Two new tables record a "Copy from Rev. 2" run, `program_framework_copy_items` and `program_framework_copy_runs` (ids and
  digests only, never narrative text or file names); an older image ignores them. The copy appends to the Rev. 3 program and never overwrites what is
  there, and it changes nothing in the Rev. 2 program. CMMC programs stay on Rev. 2.
* **Reference data that ships in the image.** The DoD values for the Rev. 3 organization-defined parameters (from the DoD CIO memorandum of 2025-04-10)
  and the operating system end-of-life dates (Windows 10 and Windows 11, from Microsoft's lifecycle pages as of 2026-11-30) are part of the image and are
  read without any network call. Both were checked by a person against the source before release (`docs/DOD_ODP_VERIFICATION.md`,
  `docs/OS_LIFECYCLE_VERIFICATION.md`). In an air-gapped install they do not update themselves: a newer release brings newer dates. The SSP prints the
  version of the lifecycle table and the date it was evaluated on.
* **Responsibility per objective (issues #252, #96).** `control_objectives` gains `responsibility` (`OWN` by default, `SHARED` or `INHERITED`) and
  `provider_vendor_id` (a vendor of the organization's register; cleared automatically when that vendor is deleted), and `control_objective_events` gains
  `old_responsibility`, `new_responsibility` and `provider_changed`. No row is changed: every existing objective reads as Own. It is a label only and no
  status, roll-up, score or POA&M item reads it. An older image still starts, ignores the columns and leaves them as they are when it saves an objective.
  **Nothing in this change is one-way.**
* **User devices by operating system (issue #245).** Three new tables, all following the program row-level-security pattern:
  `program_unmanaged_device_counts` (how many devices of an operating system release no inventory covers, with a note that may be CUI),
  `program_os_lifecycle_drafts` (draft POA&M items for operating systems past end of life: a draft is part of the POA&M exports only after a person
  accepts it) and `program_device_lifecycle_events` (the history: counts, ids and the note's digest and length, never the note; append-only). Nothing here
  writes an asset, an existing POA&M item or a control. An older image ignores the three tables. **Nothing in this change is one-way.**
* **Network and data flow diagrams in the SSP (issue #244) add no table.** A diagram is an approved document of the register linked to its checklist
  entry. The checklist gains three recommended entries (a data flow diagram for CMMC Level 2, and a network diagram and a data flow diagram for NIST SP
  800-53), so the "expected documents" count of those programs rises after the upgrade. The printed or downloaded SSP now contains the diagram images,
  so treat that file like the diagram itself.
* **Retired asset scan columns (issue #216).** `enclave_assets.compliance_score` and `enclave_assets.last_scanned_at` held values from the early
  simulator and are no longer written or shown. At the first start they are set to empty once, for every asset (this briefly lifts and restores row
  security on `enclave_assets` inside one statement, like the other one-time data fixes). The columns stay, so an older image still starts.
* **What people will see in the SSP and the POA&M after the upgrade.** An SSP exported after the upgrade differs from one exported before it from the
  same answers: for a CMMC control it prints the requirement text of the assessment guide where it printed a summary, an objective marked Not applicable
  prints its reason (or "no reason is recorded" for an older answer), section 2.1 gains the subsections 2.1.3 to 2.1.5, and six Level 2 control summaries
  that described a different requirement are corrected (3.1.10, 3.1.11, 3.3.3, 3.4.8, 3.7.6, 3.10.6). The evidence storage path of the host is shown to
  platform administrators only.

**Rolling back from 0.6.0, in short.** Restore the dump taken before the upgrade, then set `IMAGE_TAG` back (step 4). Without the dump an older image
starts only while none of these has happened: a member holds the Admin role or an Admin invitation is pending, a control history event with the source
`objective-rollup` exists, or a NIST SP 800-171 Rev. 3 program exists. The new account event codes cannot be narrowed again, but an older image still
starts with them. Everything else in this release is ignored by an older image.

### Upgrading from 0.6.0 to 0.6.1

A small release: no table, column, index or environment variable is added or changed, and the image and database versions are the same as in 0.6.0.
Take the backup in step 1 below as for every deploy; rolling back is only setting `IMAGE_TAG` back to `v0.6.0`, with no restore.

* **Pages and dialogs load on demand.** The browser downloads the first page only (about 857 kB of script, was about 1520 kB) and fetches the
  other pages in the background after sign-in. A browser tab left open across the upgrade still holds the old file names: when it asks for a page
  it has not opened yet, it shows "... could not be loaded" with a **Reload application** button. Ask people to reload after the upgrade.
* **CMMC Level 1: no end-of-life POA&M drafts.** A framework that permits no POA&M no longer stages or accepts draft items for operating
  systems past end of life: the two requests answer 409 `poam_not_permitted`, and the POA&M page and SSP 2.1.3 say to upgrade or replace the
  operating system. A draft staged under 0.6.0 on a Level 1 program stays as it is and can be dismissed; an item that was already accepted
  stays in the POA&M and its exports. Nothing is deleted. Other frameworks are unchanged.
* **Dependencies.** The npm packages were updated within their current major versions (Express 5.3.0, pg 8.23.1, React 19.3.1 among them).
  No package was added.

### Upgrading from 0.6.1 to 0.7.0

Take the backup in step 1 below first. The schema changes apply themselves at the first start. Coming from an older release, read
the sections above as well. What people will notice on screen is in [RELEASE_NOTES.md](RELEASE_NOTES.md).

**Before you upgrade**

* Decide which organizations must be suspended. A suspension set in 0.6.1 was only a mark in one administrator's browser and is
  not carried over: every organization is active after the upgrade until a platform administrator suspends it.
* Have users upload the evidence files their browser lists under "Only in this browser". From this release a browser deletes what
  it kept for an organization once the server no longer lists that person as a member, and those files have no other copy.
* Check scripts that call the API (see "What changes for scripts" below).

**What the first start does to the database**

* **One repair updates existing rows.** Evidence copied to an equivalent control of another framework could be stored with a
  placeholder instead of its SHA-256. Each such copy in `evidence_metadata` takes the SHA-256 and the size of its original, once.
  Only a copy that differs from its original changes, and only when the original has a real SHA-256 and belongs to the same
  organization; a copy that has no program yet is skipped. Originals, files on disk and all other columns are not touched. The
  repair briefly lifts and restores row security on the table inside one statement, like the earlier one-time data fixes, and a
  comment on the column marks it as done.
* **Everything else adds and changes no existing row:**
  * `tenants.suspended_at`: set while an organization is suspended (issue #416).
  * `rls_tenants_platform_directory`: a SELECT-only policy that lets the server list every organization for a platform
    administrator (name, id, suspension, active member count and whether they belong to it; issue #424).
  * `program_ssp_versions`, `program_sprs_submissions` and `program_ssp_record_events` (issues #361, #362): saved SSP versions,
    the scores submitted to SPRS, and the approvals, deletions and voids of both. All three are append-only: a trigger refuses
    UPDATE and TRUNCATE, and deleting a program removes its rows. A version holds the SHA-256 and length of the document and the
    facts read when it was saved, never the document text, and an approved version is never changed. The note of a submission
    (at most 500 characters) may be CUI, so treat a backup like the notes of the register.
  * `program_responsibility_imports` and `program_responsibility_suggestions` (issue #334): imports of a provider's
    responsibility matrix and the labels they suggest. The file, its name and the provider's name are not stored; the provider is
    a vendor of the register and is cleared from a row when that vendor is deleted. A suggestion changes nothing until a person
    accepts it, and accepting sets the objective's responsibility label only (the history records the person). Deleting an
    import removes its suggestions and keeps the labels already accepted.
  * `programs.ssp_report_options` (issue #363): the report options a program's SSP export starts from, six switches, never CUI.
    Empty means the full plan. Each change is recorded in `program_inventory_events` (action `ssp_report_options_changed`, the
    option keys that are off before and after, never text).
  * No change for issue #423: `program_inventory_events` also records action `document_exported` (the kind of document and the
    format, never a file name) when a member exports a document of a program.
  * `program_assignments.due_on` (issue #364): an optional due date. Assignments can now also name the reviewer of a register and
    the owner of a tool (target kinds `register` and `tool`). The history of an assignment adds `detail.due { from, to }` (dates
    only) when the date changes, and deleting a tool removes its owner assignments in every program of the organization.
  * `program_data_inventory.handles_itar` and `handles_ear`: whether the program handles ITAR or EAR data. Empty means not
    answered.
  * The account event log accepts `tenant_suspended` and `tenant_reactivated`. The check is rebuilt once.
* The five new tables follow the program row-level-security pattern, and the database role needs nothing new.

One environment variable is added: `SSP_AI_GAP_OBJECTIVES` (empty means the behaviour of 0.6.1; see `docs/SSP_IMPORT.md`).

**Organization suspension**

* While an organization is suspended, every request by a signed-in member for its data is refused (403, reason
  `tenant_suspended`), and so is every scanner push or check with one of its service tokens (403 `tenant_suspended`). The tokens
  are not revoked and work again after reactivation.
* Sign-in and account pages, the list of the person's organizations (which marks the suspended one), what's new, accepting an
  invitation and the platform console stay open. Jobs already running, the vulnerability scheduler and retention continue.
* A platform administrator who is a member of the organization is not refused. One who is not a member gets no access from this.

**What changes for scripts**

* An evidence record takes its file once. Uploading different content to a record that already has its file answers 409
  `evidence_already_uploaded`: create a new evidence record instead. Sending the same content again is accepted. A record written
  by the vulnerability snapshot refuses every upload (409 `evidence_system_managed`).
* Evidence answers no longer contain the storage path on the server.
* A request that fails before it reaches a route, or in a route that stops unexpectedly, is answered with JSON (`error` and `code`),
  for example 400 `malformed_request` or 413 `request_too_large`. The log holds one line with the type and status, never the
  request.
* When the database cannot answer who belongs to an organization, the request is refused with 503 `membership_unavailable`. Try
  again; nothing was written.

**Check the upgrade**

1. `GET /api/v1/health` reports `"version":"0.7.0"` and `"database":"connected"`.
2. `docker compose logs singularity-app` shows
   `[PostgreSQL] Database schema, control mappings, and RLS policies verified.` and no `[FATAL]`.
3. The new tables and the repair marker exist (this only reads; expect `5` and a text that ends in `(#396)`):

   ```bash
   docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('program_ssp_versions', 'program_sprs_submissions', 'program_ssp_record_events', 'program_responsibility_imports', 'program_responsibility_suggestions')"
   docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c "SELECT col_description('evidence_metadata'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'evidence_metadata'::regclass AND attname = 'file_hash'))"
   ```
4. Ask people to reload browser tabs that were open during the upgrade.

**Rolling back to 0.6.1.** The way back that also returns the data to its earlier state is step 4: restore the dump, then set
`IMAGE_TAG` back. Everything recorded since the upgrade is lost. A 0.6.1 image also starts on the upgraded database without a
restore, because it ignores the new tables and columns, but take care of these first:

* **It does not enforce a suspension.** Members and scanners of a suspended organization get in again. List the suspended
  organizations and decide how to keep people out, for example by removing the members:

  ```bash
  docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c "SELECT id, name, suspended_at FROM tenants WHERE suspended_at IS NOT NULL"
  ```
* **Its My Responsibilities screen breaks while `register` or `tool` assignments exist.** Remove them in the application before
  going back, or delete them afterwards (this cannot be undone and is not recorded in the history):

  ```bash
  docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c "DELETE FROM program_assignments WHERE target_kind IN ('register', 'tool')"
  ```
* It shows the two new account event codes as unrecognised, and the check cannot be narrowed again.
* The evidence repair stays in place and does no harm. It does not run a second time: copies made while 0.6.1 runs again can carry
  a placeholder, and a later upgrade does not repair them.

### Upgrading from 0.7.0 to 1.0.0

1.0.0 runs the same code as 0.7.0. There is no schema change, no new environment variable and no data repair. Coming from 0.6.1
or older, follow "Upgrading from 0.6.1 to 0.7.0" above; its steps apply unchanged when the target is 1.0.0.

1. Take the backup in step 1 below, as for every upgrade.
2. Set `IMAGE_TAG=v1.0.0` (or take the `docker-compose.yml` of this release, which defaults to it) and run
   `docker compose pull` and `docker compose up -d`.
3. `GET /api/v1/health` reports `"version":"1.0.0"` and `"database":"connected"`, and `docker compose logs singularity-app`
   shows no `[FATAL]`.

**Rolling back to 0.7.0.** Set `IMAGE_TAG` back to `v0.7.0` and start again. No restore is needed, because the database is
the same for both.

What makes an upgrade safe is the release routine around it:

1. **Back up first.** Create the backup folder once, then before every deploy, and on a schedule in between (nightly is the
   recommendation; see docs/GO_LIVE_CHECKLIST.md). A backup is **two things taken together**: the database dump and the
   evidence directory (`EVIDENCE_DIR`: uploaded evidence, SSP documents and scanner payloads live there, not in the
   database). `cmmc_compliance_db` and `postgres` below are the default `POSTGRES_DB` and `POSTGRES_USER`; use yours, and
   your own backup path:

   ```bash
   docker exec singularity-db pg_dump -U postgres -Fc cmmc_compliance_db > /backups/db-$(date +%F-%H%M).dump
   tar -C "$EVIDENCE_DIR" -czf /backups/evidence-$(date +%F-%H%M).tar.gz .
   ```

   Both hold CUI: keep the backup folder on the enclave host (or on media with the same access controls as the database
   directory), never on a shared drive. `pg_dump` does not include roles: a restore to a new host creates the application
   role first (the init script does it on a fresh volume; "Existing data volume" below does it by hand).
2. **Keep `.env` the same between deploys, apart from `IMAGE_TAG`.** In particular `POSTGRES_DB`, `APP_DB_USER`, `LOCAL_AUTH_SECRET`,
   `MFA_ENCRYPTION_KEY` and every path in the table above. Each one changed by accident looks like data loss: a different
   database name or `DB_DATA_DIR` starts an empty database beside the real one (the real one is untouched), and a different
   `LOCAL_AUTH_SECRET` signs everyone out (and, without `MFA_ENCRYPTION_KEY`, ends every enrolled factor; see "Secrets and
   rotation" above). Changing `POSTGRES_PASSWORD` or `APP_DB_PASSWORD` in `.env` does not change the role's password once
   the database exists: run `docker exec -it singularity-db psql -U postgres -d cmmc_compliance_db -c "\password grc_app"` (or
   `postgres`) and then update `.env`.
   **One-time step before the first deploy of the release that runs as a non-root user (#146).** The container now runs as
   uid 1000, so an existing evidence directory (owned by root) must be handed over first, or the app refuses to start:

   ```bash
   docker compose stop singularity-app && sudo chown -R 1000:1000 "$EVIDENCE_DIR"
   ```
3. **Deploy**: set `IMAGE_TAG` in `.env` to the release you mean to run (`vX.Y.Z`, never `latest`, so that a rollback has
   a name; see "Releases"), then `docker compose pull && docker compose up -d`. Then check: `GET /api/v1/health` reports
   the new `version`, `buildCommit` and `"database":"connected"`, and you can sign in. Read `docker compose logs singularity-app` for
   `[Startup]` warnings and `[PostgreSQL]` notes (backfill, `ssp_documents`).
4. **If something is wrong, restore** the dump taken in step 1 (stop the app container first so nothing writes meanwhile):

   ```bash
   docker stop singularity-app
   docker exec singularity-db dropdb -U postgres --force cmmc_compliance_db
   docker exec singularity-db createdb -U postgres cmmc_compliance_db
   docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c 'REVOKE ALL ON DATABASE cmmc_compliance_db FROM PUBLIC' -c 'GRANT CONNECT ON DATABASE cmmc_compliance_db TO grc_app'
   docker exec -i singularity-db pg_restore -U postgres -d cmmc_compliance_db --exit-on-error < /backups/db-<date>.dump; echo "exit=$?"
   tar -C "$EVIDENCE_DIR" -xzf /backups/evidence-<date>.tar.gz
   sudo chown -R 1000:1000 "$EVIDENCE_DIR"
   docker start singularity-app
   ```

   The restore goes into an **empty** database, and it must print `exit=0` and no error. Do not restore over the upgraded
   database with `--clean`: the tables a newer release added point at older ones, so those cannot be dropped, `pg_restore`
   carries on past the errors, and the result mixes rows and tables of both releases (issue #447). `dropdb` deletes
   everything recorded since the dump, which is what a rollback means, so check first that the dump file is the one you
   want and is not empty. The dump does not carry the two database-level permissions, which is why they are repeated
   here; use your own names if `POSTGRES_DB` or the application role differ from the defaults.

   **A rollback is this restore plus the previous `IMAGE_TAG`**, not the previous release alone: an older release
   re-creates narrower check constraints at startup, and rows written by the newer release can make that fail, so the old
   image may not boot against the newer data. Restore the dump taken in step 1, then set `IMAGE_TAG` back and start.

**Stopping the app.** `docker stop singularity-app` (or `docker compose down`) sends SIGTERM, which the server handles: it
stops accepting connections, cancels any SSP import that is running or queued (the import shows "The server was shut down
while this import was running. Upload the document again."), stops a vulnerability-management run in progress at its next
step (it shows "The server was shut down while this run was being processed. ..."; the scanner's next push sends the data
again, or an owner can reprocess the run; runs still waiting stay received and are processed after the next start), stops the document-reader child processes, closes its database
connections and exits, all within 8 seconds, inside Docker's default 10-second stop timeout. The compose file runs the app with
`init: true`, so the signal reaches the server and leftover processes are reaped. Its log shows `[Shutdown] SIGTERM received`
and `[Shutdown] complete` (signal and counts only, never a document, file or person). A container killed outright
(`docker kill`, power loss) leaves an unfinished import, which is picked up again about two minutes after the next start, when
its tenant's imports are listed.

**Is the app looking at the right database?** If everyone is signed out and nobody can sign in after a deploy, check before
changing anything: `docker inspect singularity-db --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'`
shows the data directory in use, `docker exec singularity-db psql -U postgres -l` lists the databases, and
`docker exec singularity-db psql -U postgres -d cmmc_compliance_db -c "SELECT count(*) FROM local_users"` shows whether accounts exist.
`PLATFORM_ADMIN_EMAILS` closes the first-time setup wizard: on an empty database with it set, create the administrator with
`docker exec -e LOCAL_USER_PASSWORD singularity-app npm run auth:create-user -- <email> "<name>"` (set
`LOCAL_USER_PASSWORD` in the shell first, for example with `read -rs LOCAL_USER_PASSWORD && export LOCAL_USER_PASSWORD`).

## Existing data volume (already initialised before this change)

The init script only runs when the volume is first created. For an existing deployment, run this once as the admin user,
connected to the application database (`docker exec -it singularity-db psql -U postgres -d cmmc_compliance_db`):

```sql
CREATE ROLE grc_app WITH LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- the application role may not create extensions, so they must exist before the app starts:
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
-- only the roles named here may connect to the database:
REVOKE ALL ON DATABASE cmmc_compliance_db FROM PUBLIC;
GRANT CONNECT ON DATABASE cmmc_compliance_db TO grc_app;
GRANT USAGE, CREATE ON SCHEMA public TO grc_app;
-- tables, sequences and functions created earlier by the admin user must be owned by the app role. PostgreSQL refuses
-- REASSIGN OWNED for the built-in postgres role, so change them one by one (functions of the extensions stay as they are):
DO $$
DECLARE q text;
BEGIN
  FOR q IN
    SELECT format('ALTER TABLE public.%I OWNER TO grc_app', c.relname)
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) = 'postgres'
    UNION ALL
    SELECT format('ALTER SEQUENCE public.%I OWNER TO grc_app', c.relname)
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) = 'postgres'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i'))
    UNION ALL
    SELECT format('ALTER FUNCTION %s OWNER TO grc_app', p.oid::regprocedure)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND pg_get_userbyid(p.proowner) = 'postgres'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE q;
  END LOOP;
END $$;
```

Replace `postgres` in the three conditions if your admin user has another name, and run it while connected to the
application database.

Then point `DB_USER` / `DB_PASS` at the new role and verify:

```bash
DB_HOST=... DB_USER=grc_app DB_PASS=... DB_NAME=cmmc_compliance_db npm run db:verify-rls
# or, under compose, with the container's own settings:
docker exec singularity-app npm run db:verify-rls
```

The script also proves the vulnerability-management tables' isolation, that the composite foreign keys refuse a finding attached to another tenant's asset, and that the two SELECT-only discovery policies (`app.vm_token_hash` for the service-token lookup, `app.vm_scheduler` for scheduler enumeration) see nothing without their setting. Section 7 also proves `local_user_password_history`: a global table without row security, a CHECK that admits only bcrypt hashes, that a password change records the previous hash and keeps only `PASSWORD_HISTORY_DEPTH` of them (none for a temporary password), and that deleting the account deletes its history. Section 3e proves the operator pass for the history of deleted programs (the daily sweep leaves it, the pass deletes it through the per-program deletes, and FORCE row security is back afterwards). **PostgreSQL 15 or later is required**: the vulnerability-management schema uses `ON DELETE SET NULL (column)`, which older versions reject (the bundled compose file ships 16). Startup now enforces this: `initDb` refuses to continue on PostgreSQL older than 15 and reports `PBC-GRC requires PostgreSQL 15 or later; found <version>`.

## Local development without PostgreSQL

The server never falls back to memory on its own. To use the in-memory store (data is lost on restart; never in
production) set `DB_MODE=memory` explicitly, e.g. in `.env`:

```
DB_MODE=memory
```

`DB_MODE=memory` and `ALLOW_DEV_MOCK_TOKENS=true` run only with `NODE_ENV=development` or `NODE_ENV=test`; any other value,
and an unset `NODE_ENV`, counts as production and the server refuses to start with them (the superuser-role refusal and the
MFA-off warning follow the same rule). `npm run dev` (and `dev:server`) start `server/dev.ts`, which sets `development`
unless the shell or `.env` already set `NODE_ENV`; `npm start` and the container start `server/index.ts` and take `NODE_ENV`
as given, logging a `[Startup]` warning when it is unset. Never use `npm run dev` on an installation.

## The cloud deployment was retired

A former Google Cloud deployment (Firebase sign-in, Cloud SQL, a GCS evidence bucket) held demo data only and is being shut
down. PBC-GRC is on-premises only: this build refuses to start with an `AUTH_MODE` or `STORAGE_PROVIDER` value other than
`local`.

* Evidence rows that still name a cloud path (`gs://`) or carry a cloud sync status (`gcs_synced`, `gcs_signed_url`) are legacy and cannot be read; the demo data they pointed at is gone with the deployment.
* Accounts from that deployment do not exist here. Create the first administrator with `scripts/createLocalUser.ts` or the
  setup wizard, then invite members.
