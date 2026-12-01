# 01 — Stack, tenancy and offline architecture

Date: 2026-11-29. Status: proposed ADR; inputs: Antigravity P-01 through P-06 handoff.

## Decision and alternatives
Use a TypeScript modular monolith: Next.js/React PWA, NestJS API/workers, PostgreSQL and private object storage. Redis is optional disposable cache/rate limiting and queue acceleration; PostgreSQL outbox is the durable work source. Pin supported versions during implementation.

| Stack | Strength | Limitation | Decision |
|---|---|---|---|
| Next.js + NestJS + PostgreSQL | One language, explicit modules/guards, generated API types | Separate UI/API services; ORM must expose SQL locks/RLS | Preferred for small full-stack team |
| React/Next.js + FastAPI + PostgreSQL | Python ecosystem and typed API schemas | Two languages and validation stacks | Prefer with Python-heavy team |
| Next.js full-stack + PostgreSQL | Fewer deployment units | Long jobs, SSE and domain authorization coupled to UI | Viable small MVP |
| Django + React | Mature admin and transactions | Frontend/backend duplication | Strong Python alternative |
| Microservices | Independent scaling | Distributed consistency and higher on-call cost | Defer until measured need |

These are engineering judgments, not benchmarks. Next.js owns presentation/BFF; API domain services own all clinical and financial writes, including writes initiated by server actions.

```mermaid
flowchart LR
  Staff[Staff PWA] --> Edge[TLS gateway]
  Patient[Patient portal] --> Edge
  Edge --> UI[Next.js]
  Edge --> API[NestJS modular API]
  API --> DB[(PostgreSQL + RLS + outbox)]
  API --> Objects[Private encrypted documents]
  DB --> Workers[Outbox and scheduled workers]
  Workers --> External[ABDM / WhatsApp / payments / Tally]
  Workers --> Events[SSE delivery]
  Events --> Staff
  Bridge[Clinic print / analyzer bridge] --> API
```

## Boundaries and tiering
| Module | Owns | Consistency boundary |
|---|---|---|
| Identity | Membership, branch scope, permissions, entitlements | Authorization on every command |
| Registration / clinical | Patients, visits, signed versions, Rx | Transaction per clinical command |
| Scheduling / IPD | Slots, admissions, bed intervals | Database constraints, not Redis locks |
| Lab / pharmacy | Orders, samples, reports, batch ledger | Signed immutability and stock conservation |
| Finance | Invoice, allocation, payment, credit note, refund | Exact money and locked balance updates |
| Integration | Inbox, outbox, consent artifacts, exports | At-least-once delivery, idempotent effects |

`tenant_feature(tenant_id, feature_key, enabled, config_version)` plus branch overrides activate P-06 phases. All tiers use one migrated schema. Tier changes need no tenant-specific DDL; new software releases still need migrations. Route/nav guards improve UX; server entitlement checks enforce access. Disabling modules must preserve historical access and financial reconciliation.

## Tenant and branch isolation
Tenant = legal customer/data boundary. Branches belong to tenant. Patients have tenant UHID; clinical access additionally requires branch/care relationship and permission. Never search patients across tenants.

| Option | Isolation / operations | Use |
|---|---|---|
| Shared tables + tenant_id + RLS | Low cost, pooled operations; comprehensive policy/FK testing | Default |
| Schema per clinic | Migration fan-out, search_path risk, shared DB blast radius | Avoid default |
| Database per tenant | Stronger restore/customer isolation; higher cost | Contractual high-isolation tier |
| Shared tenant shards | Directory routing and migration complexity | After measured DB pressure |

Every owned table has tenant_id NOT NULL and children reference `(tenant_id,parent_id)`. Derive tenant/branch from authenticated membership, never body alone. Runtime role is non-owner NOBYPASSRLS; ENABLE and FORCE RLS. Superusers still bypass policies. [PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

```sql
ALTER TABLE patient ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_guard ON patient
 USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
BEGIN;
SELECT set_config('app.tenant_id', $1, true); -- validated; transaction-local
-- Queries use this same checked-out connection.
COMMIT;
```

Missing scope returns no rows. Never retain session scope across pooled requests. RLS protects against query mistakes, not a compromised API credential able to set context. Restrict SQL grants, network access and dynamic SQL. Branch-sensitive tables need branch/care policies and service checks. Workers set validated tenant context; global exports use a separate audited identity.

## Offline options and protocol
| Approach | Benefit | Cost / failure | Choice |
|---|---|---|---|
| PWA + IndexedDB encrypted queue | Zero install; selective drafts | Browser eviction, shared devices, unreliable background sync | MVP with limits |
| Replication engine such as PowerSync | Managed sync subscriptions | Extra service/licensing; domain conflict rules still needed | Pilot evaluation |
| CouchDB/PouchDB-style replication | Local edits and replication | Relational financial consistency remains custom | Not primary ledger |
| Clinic edge server | LAN operation without WAN | Hardware support, patching, split-brain | Separate hospital option |

Draft envelope: `{operation_id,device_id,tenant_id,branch_id,entity_id,base_version,client_time,payload,schema_version}`. Device UUIDs identify drafts; server timestamps determine committed order. Unique `(tenant_id,device_id,operation_id)` stores payload hash and outcome; changed-payload replay fails. Pull uses server cursor, tombstones and scoped snapshots. Stale cursors force resnapshot while retaining unsynced drafts.

1. Cache only assigned minimum records; proposed offline access lease 8h, draft retention 24h, pending product approval.
2. Encrypt local payload with device/session key; no PHI in service-worker URL caches. Encryption does not defeat active XSS. Disable offline PHI on unmanaged/shared devices unless enrolled.
3. Permit demographic proposals, vitals and unsigned notes. Booking requests remain unconfirmed. Final Rx/report signing, dispensing, bed allocation, finalized invoices, refunds and payment-success claims require server access.
4. Reconnect: reauthenticate, recheck scope/version and validate each operation; return accepted/conflict/rejected. Never silently discard conflict or use last-write-wins for clinical facts.
5. Merge only nonoverlapping administrative changes. Clinician reviews overlapping notes. Signed records accept addenda only. Clear reachable caches on logout/revocation; remote revocation cannot instantly erase an offline device.

SSE is delivery, not truth: durable event sequences, Last-Event-ID and snapshot recovery. Close streams on branch switch. Queue config explicitly skips optional stations; workers persist TAT deadlines and critical alert acknowledgements. Browser timers are cosmetic.

## Acceptance and product decisions
- Test tenant/branch/patient isolation through APIs, jobs, object URLs, reports, SSE, caches and pooled connections; missing scope must fail closed.
- Branch switching validates membership, issues a fresh scoped session, clears client state and closes old streams.
- `lab_verifier` is a permission on verified doctor + specialty credential, not a broad admin role.
- Confirm offline limits, approved devices, care access across branches, and outage tolerance.
- LIS and printing use independent local bridges; no browser-direct medical device control.

References: [NestJS modules](https://docs.nestjs.com/modules), [FastAPI features](https://fastapi.tiangolo.com/features/), [Next.js docs](https://nextjs.org/docs). Context7 corroborated official PostgreSQL RLS behavior; see [research record](00-research-and-toolchain.md).
