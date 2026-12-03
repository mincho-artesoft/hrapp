# Cloud Calendars API (NestJS)

The production API, durable APNs queue, booking scheduler and data store run on Hetzner.
The dedicated AWS mail handler runs SES and uses DynamoDB for send limits.
See [operations and storage](HETZNER_STORAGE.md).

## Layout

```
src/
  util/            ids, ics (RFC 5545), verify  — pure ports
  store/           keys.ts (data model) + StoreService (S3 CRUD)
  email/           EmailService (SES)
  core/            CoreService (regenerate, createCalendar, tokens, entitlement)
                   + CoreModule (@Global) + AuthGuard
  common/          ApiResult helper, AuthGuard, AllExceptionsFilter
  calendar|me|shared-event/   controllers + services per resource
  bootstrap.ts     shared Nest app config (CORS, rawBody, filter)
  standalone.ts    production HTTP API and reminder worker
  email/mail-handler.ts  AWS email-only handler
  lambda.ts        previous calendar runtime (disabled)
  local.ts         local HTTP server for dev
```

## Develop

```bash
npm install
npm run build                 # tsc -> dist/
AWS_REGION=us-east-1 CAL_BUCKET=cal.cloud-calendars.com \
  FEED_HOST=cal.cloud-calendars.com PORT=3010 node dist/local.js
```

Leave `EMAIL_FROM` unset locally so SES sends become no-ops. Book with
`success@simulator.amazonses.com` to exercise the flow without real email.

## Deploy

```bash
bash deploy.sh package        # build + zip only (dist + prod node_modules, pinned SDKs)
bash deploy.sh                # same local package build
CALENDAR_SSH_HOST=wonek-aleksandar CALENDAR_SSH_CONFIG=/path/to/ssh-config ALLOW_PRODUCTION_DEPLOY=I_UNDERSTAND_THIS_UPDATES_LIVE \
  bash deploy.sh production   # CUT OVER live only after explicit approval
```

Production releases switch the local Nginx upstream after checking the new container. Mail is deployed independently.
Build its ZIP with `python3 hetzner/package-mail.py /tmp/cloud-calendars-api-nest.zip /tmp/calendar-mail.zip`.
The function is `cloud-calendars-mail` in us-east-1 with handler
`dist/email/mail-handler.handler`. Preserve its role and configuration on update.
The legacy Lambda deployment script targets the retired calendar function.

## Sharing compatibility with older apps

The sharing API retains its existing sessions, identifiers, roles and feed URLs.
Compatibility checks use the 1.7.0 wire model (iOS source `84ca418bc`) as a baseline.
The sharing API and event wire model are unchanged in the 1.7.1 source
(`36dfc4c30`); the new app version is 1.7.2:

- Missing `travelTime`, `attachments` or `videoCallURL` on an older client's edit
  preserves the existing value, for both individual events and calendar snapshots.
  Explicit null/empty values from capable clients clear those fields normally.
- Calendar kind remains immutable when an older client omits `calendarKind`.
- Conditional snapshot writes reject concurrent replacements instead of silently
  overwriting newer data with a stale legacy snapshot.
- Event QR codes retain title/start/end/allDay and the existing scoped identifiers
  required by older scanners. Long optional content is fetched from the feed.
  Link previews use canonical event metadata, including for compact incoming links.
- Past-event invitations remain available. New server pushes still require an app
  version that registers its APNs installation; old apps retain their prior behavior.

This is sharing compatibility, not restoration of the retired Booking product.
Automated API/wire-format and actual QR-image decoding tests are not a substitute
for a final smoke test of the exact distributed App Store binary before release.
Production was deployed with explicit user approval on 2026-09-09. See
[the release record](PRODUCTION_RELEASE_2026-09-09.md) for verification and rollback.
The existing production environment was preserved; server invitation pushes
remain disabled there until production APNs/SQS configuration is added.

## Historical Lambda rollback (pre-Hetzner)

The pre-NestJS backend is snapshotted for one-click restore at
`~/work/cloud-calendars-api-backup-2026-08-30/` (the exact code zip + config):

```bash
bash ~/work/cloud-calendars-api-backup-2026-08-30/restore.sh
```

That redeploys the original `index.mjs` code and resets the handler to
`index.handler` with the original env. The HTTP API, domain, IAM role, and S3
bucket are untouched by either direction, so the swap is fully reversible.

## Email abuse guard — 2026-10-31

The email service now requires `EMAIL_GUARD_TABLE=mail-forwarder-security` before
sending. Its role needs DynamoDB PutItem/UpdateItem only on this shared private
us-east-1 table. Production and debug were configured independently. Each sender
has atomic limits of30 emails/hour and150/day, and each recipient5/hour and15/day.
Identical destination/subject/body is claimed once per10-minute time bucket.
Claims and quota updates are transactional across Lambda instances. Hashes, counters
and expiries are stored; message text and email addresses are not stored in the table.
The table TTL attribute is `expires`. These limits do not replace endpoint auth.

SES SDK send retries are disabled because SES lacks an idempotency key. Uncertain
acceptance is not automatically retried within the deduplication window. Rate-limited
or failed mail is logged without recipient/subject/body. Existing calendar writes
continue; throttled mail needs manual review and is not automatically queued. This
is a delivery-versus-abuse tradeoff; do not describe this mechanism as exactly-once
or guaranteed delivery. IAM limits each function to its own From address and the
cloud-calendars.com identity. Do not restore the old unscoped `ses-send` policy.

Before deploying a new environment configure the table and role permissions; an
unconfigured guard fails closed for email. Existing SES BOUNCE/COMPLAINT account
suppression remains enabled. Local tests intercept both SES and the guard:

```bash
npx ts-node test/email-send-guard.ts
TS_NODE_TRANSPILE_ONLY=true npx ts-node test/email-qr-regression.ts /tmp/calendar-mail-qa
TS_NODE_TRANSPILE_ONLY=true npx ts-node test/email-qr-compatibility.ts /tmp/calendar-mail-compat
```
