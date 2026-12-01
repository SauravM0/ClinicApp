# 05 — DevOps, cost and scaling

Date: 2026-11-29. Planning estimates, not vendor quotes or measured capacity. Inputs: P-01/P-06; budget assumes an OPD-heavy fleet, not 1,000 full hospitals.

## Hosting options
| Platform | India placement | Operational tradeoff | Recommendation |
|---|---|---|---|
| AWS containers/VMs + RDS PostgreSQL + S3 | Mumbai ap-south-1; Hyderabad ap-south-2 | Managed HA/PITR/IAM; networking and database baseline cost | Preferred production baseline if team knows AWS |
| GCP Cloud Run/VMs + Cloud SQL + GCS | Mumbai asia-south1; Delhi asia-south2 | Managed runtime/DB; SSE concurrency and connection limits need tuning | Equivalent alternative with GCP-skilled team |
| India VPS + Coolify + PostgreSQL | Provider must contractually confirm India facility and backup location | Low cash cost; team owns patching, failover, restore and host security | Pilot or staffed operations only |
| Lightsail | Check service availability separately from AWS region availability | Predictable bundles; HA and network constraints require review | Small pilot; do not infer Hyderabad availability |

AWS lists Mumbai and Hyderabad; GCP Cloud SQL lists Mumbai and Delhi, not Hyderabad. [AWS India](https://aws.amazon.com/local/india/), [Cloud SQL locations](https://docs.cloud.google.com/sql/docs/postgres/locations?hl=en). Coolify deploys containers; it does not itself supply managed database availability. [Coolify docs](https://coolify.io/docs/)

Use an India primary and India recovery region; keep clinical content out of global CDN caches, third-party session replay and analytics. Review provider service-specific data processing terms and support access. No Kubernetes prerequisite: start with managed containers or a small VM deployment plus managed DB.

## Workload and sizing assumptions
| Input / derived workload | 10 clinics | 100 clinics | 1,000 clinics |
|---|---:|---:|---:|
| Visits: 50/day × 26 working days/clinic | 13,000/mo | 130,000/mo | 1,300,000/mo |
| Concurrent staff: 2/clinic | 20 | 200 | 2,000 |
| API peak: 1 request/10s/user × 5 burst factor | 10 req/s | 100 req/s | 1,000 req/s |
| New documents: 0.5 MB/visit | 6.5 GB/mo | 65 GB/mo | 650 GB/mo |
| 12-month document corpus, decimal units | 78 GB | 780 GB | 7.8 TB |
| Raw structured data: 20 KB/visit, before indexes/audit | 0.26 GB/mo | 2.6 GB/mo | 26 GB/mo |
| Starting application capacity, benchmark required | 2 × 1–2 vCPU | 3–6 × 2 vCPU | 8–20 × 2–4 vCPU |
| Starting DB class, HA standby additional | 2 vCPU / 8 GB | 4–8 vCPU / 16–32 GB | 16–32 vCPU / 64–128 GB |

Allow 3–5× raw structured-data volume for indexes, history and audit, plus free disk headroom. PDF rendering uses separate bounded workers. Excludes radiology DICOM/video, voice-AI, large imported archives and hospital MAR/device telemetry. Those require a separate capacity model. Reserve connection pools across all replicas below database capacity; PgBouncer transaction mode requires transaction-local tenant scope.

## INR monthly budget model
Model date 2026-11-29; 730 runtime hours/month. All amounts are explicit engineering allowances, not extracted SKU prices. Vendor pricing depends on region, edition, HA, storage, backup and transfer. Price references checked: [AWS RDS PostgreSQL](https://aws.amazon.com/rds/postgresql/pricing/), [Lightsail](https://aws.amazon.com/lightsail/pricing/), [GCP Cloud SQL](https://cloud.google.com/sql/pricing).

For USD quotes use a **planning assumption** INR 90/USD, not a current exchange-rate claim. Replace it and attach a saved regional calculator quote before procurement. Generic formula: `730 × Σ(instance_count × hourly_rate) + GB-month storage + backup + transfer + requests + fixed services`; then convert currency and add contingency/tax as applicable.

| Production cost component (INR/month) | 10 | 100 | 1,000 |
|---|---:|---:|---:|
| App + worker compute allowance | 9,000 | 30,000 | 160,000 |
| Managed PostgreSQL including HA allowance | 14,000 | 45,000 | 240,000 |
| Cache / queue acceleration | 2,000 | 6,000 | 25,000 |
| Documents + storage requests | 1,500 | 9,000 | 75,000 |
| Backup/PITR + regional recovery copies | 2,500 | 10,000 | 50,000 |
| Load balancer, network/egress, KMS/secrets | 4,000 | 12,000 | 55,000 |
| Metrics/logs and small staging allowance | 3,000 | 8,000 | 45,000 |
| **Subtotal** | **36,000** | **120,000** | **650,000** |
| **With 25% contingency** | **45,000** | **150,000** | **812,500** |
| **Per clinic with contingency** | **4,500** | **1,500** | **812.50** |

These allowances are budget targets, not proof the example sizes fit every region/SKU. Re-price HA and network first; if quotes exceed allowance adjust budget rather than quietly remove resilience.

| Deployment envelope | 10 clinics | 100 clinics | 1,000 clinics | Interpretation |
|---|---:|---:|---:|---|
| AWS managed planning range | INR 35k–65k | INR 120k–220k | INR 650k–1,200k | Baseline above falls inside range |
| GCP managed planning range | INR 35k–70k | INR 120k–240k | INR 650k–1,300k | Requote Cloud SQL HA and runtime usage |
| Self-managed India VPS | INR 8k–20k | INR 45k–100k | INR 250k–600k | Lower infra-only cash cost; not equivalent SLA or total cost |

Ranges are our estimates. Excluded: applicable taxes, engineers/on-call, commercial support/security audit, SMS/OTP, WhatsApp/BSP fees, payment fees, ABDM onboarding effort, LIS hardware, printer bridge installation, dedicated-tenant databases and AI inference. No production SLA should be sold from the VPS range alone.

Sensitivity: twice as many visits roughly doubles document/request/variable costs, not necessarily fixed HA compute. At 1,000 clinics, 5 MB rather than 0.5 MB per visit gives 78 TB/year of documents. Five-year retention is not represented by the year-one corpus. Calculate messaging separately as `eligible billable messages × current category/market rate + BSP markup`; payment costs use the selected merchant contract.

## CI/CD and migrations
1. PR checks: formatter/typecheck, unit/domain invariants, migration lint, dependency/secret/container scanning; generated OpenAPI compatibility diff.
2. Integration environment: isolated synthetic tenants; real PostgreSQL RLS/locks, concurrent money/stock/booking tests, fake signed callbacks, FHIR fixtures and PDF glyph checks.
3. Build immutable signed container digest + SBOM. CI deploys through short-lived identity; separate nonproduction/prod accounts and secrets. Never copy real patient data into preview environments.
4. Apply expand/contract migrations with short lock_timeout and resumable backfills. Run privileged migration identity separately from app identity. Backfill per tenant with checkpoints and resource limits.
5. Canary compatible API/worker versions; measure errors, latency, queue lag and transaction invariants. Roll back app digest if safe; database rollback generally uses forward repair, not destructive down-migration.
6. Destructive schema removal only after compatibility window and restore rehearsal. Tenant feature enablement follows clinical/security release gates, not deployment success alone.

## Observability and scaling triggers
Proposed SLO: 99.9% monthly core API availability (about 43.8 minutes error budget per 730h), excluding separately defined provider SLIs; p95 routine read <300ms and write <700ms under modeled load. Clinical signature/PDF/provider workflows have separate latency budgets. These are acceptance targets, not achieved measurements.

| Signal | Initial action threshold | Response |
|---|---|---|
| CPU / API p95 | CPU >65% for 15m or latency SLO burn | Inspect profile/queries, then scale replicas |
| DB connections / lock wait | >70% pool budget or sustained lock delay | Bound pools, resolve hot rows, shorten transactions |
| Storage | <30% free or growth predicts exhaustion within 30d | Expand and validate retention; never emergency-delete records |
| Outbox / critical alert | Ordinary lag >60s; clinical alert unacknowledged beyond policy | Scale workers; escalate critical alerts to clinic staff |
| Backup / archive | Missed backup or audit archive lag >5m | Page operations; investigate integrity |
| Tenant hot spots | One tenant consumes >20% sustained DB work | Quota/report isolation, then dedicated shard/database |

Use OpenTelemetry request IDs, RED metrics, DB slow-query fingerprints and per-module errors. Never log names, ABHA, phones, note bodies, auth headers or payment payloads. Avoid patient IDs and unbounded tenant labels in metrics. Restrict operational support access and audit it.

Scale vertically/tune indexes before sharding. Read replicas serve explicitly stale-tolerant reporting, not stock availability, payment/refund authorization or immediate post-sign reads. When sharding becomes necessary: tenant directory → freeze/migrate a tenant with checksums → replay deltas → atomically switch routing → fence old writes. Preserve tenant IDs and idempotency history.

## Decisions needed
- Confirm visits/day, clinic/hospital mix, retention years, expected storage imports, pricing target and staffed on-call capacity.
- At 10 clinics, managed HA infra alone may exceed low-price subscriptions; fund pilot runway or sell a clearly defined pilot service rather than hide the cost.
- Load test the proposed capacities and obtain regional quotes before committing unit economics or SLA.
