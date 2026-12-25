# On-call Policy and Redis Cache Runbook

Owner: Platform Reliability team
Last reviewed: 2026-12-01
Applies to: all production services in the `prod-ap-south-1` region

## 1. On-call rotation

- The primary on-call engineer rotates every **Monday at 10:00 IST**.
- Each rotation has a primary and a secondary engineer. The secondary takes over if the primary does not acknowledge a page within **10 minutes**.
- On-call engineers receive a stipend of **₹4,000 per week** and one compensatory day off after any week with more than three night-time pages (22:00–07:00 IST).
- Handover happens in the `#oncall-handover` channel and must list open incidents, silenced alerts and any risky deploys planned for the coming week.

## 2. Incident severity levels

| Severity | Definition | Acknowledge within | Status update every |
|----------|------------|--------------------|---------------------|
| SEV1 | Checkout, login or payments unavailable for more than 5% of users | 5 minutes | 15 minutes |
| SEV2 | A core feature is degraded, or one region is down with failover working | 15 minutes | 30 minutes |
| SEV3 | Minor bug or internal tool outage with a workaround | 4 business hours | Daily |

For SEV1 incidents, the on-call engineer must page the **Incident Commander** rotation and open a war room in `#inc-<date>-<short-name>`. A customer-facing status page update is required within **20 minutes** of declaring a SEV1.

## 3. Escalation path

1. Primary on-call engineer
2. Secondary on-call engineer (after 10 minutes without acknowledgement)
3. Engineering manager of the owning team (after 25 minutes, or immediately for SEV1)
4. Head of Platform, Meera Iyer (SEV1 lasting longer than 60 minutes)

Never escalate by direct message only. Every escalation must also be posted in the incident channel so there is a written record.

## 4. Redis cache: high memory and evictions

### Symptoms

- Alert `RedisMemoryHigh` fires when `used_memory` exceeds **85%** of `maxmemory` for 10 minutes.
- Alert `RedisEvictionsSpiking` fires when `evicted_keys` grows by more than **1,000 per minute**.
- Product pages become slower because cache misses fall through to PostgreSQL. The cache hit ratio normally stays above **92%**; below **80%** the database CPU usually climbs past 70%.

### Diagnosis

1. Check memory and eviction policy:
   ```
   redis-cli -h cache-prod.internal INFO memory
   redis-cli -h cache-prod.internal CONFIG GET maxmemory-policy
   ```
   The expected policy is `allkeys-lru`. If it shows `noeviction`, writes will fail with `OOM command not allowed` instead of evicting.
2. Find the largest keys:
   ```
   redis-cli -h cache-prod.internal --bigkeys
   ```
   Keys under `session:*` should be small. A single key above **10 MB** is almost always a bug, most often an unbounded list in `recently_viewed:*`.
3. Check whether a recent deploy changed TTLs. Product cache keys (`product:*`) must have a TTL of **6 hours**; keys without a TTL are a common cause of slow memory growth.

### Mitigation

1. If one oversized key is the cause, delete it with `UNLINK` (non-blocking), never `DEL`, because `DEL` on a large key blocks Redis.
2. If memory is generally high, scale the cluster from `cache.r7g.large` to `cache.r7g.xlarge`. This takes about **12 minutes** and causes no downtime because replicas are promoted one at a time.
3. Do **not** run `FLUSHALL` in production. It empties the whole cache at once and sends all traffic to PostgreSQL, which caused the outage of 14 March 2026.

### Follow-up

- Add a TTL to every new cache key in code review; the linter rule `cache-key-requires-ttl` enforces this for the `catalog` and `search` services.
- Record the incident in the incident tracker within **2 business days**, including the peak memory value and the number of evicted keys.

## 5. Contacts

| Team | Channel | Escalation contact |
|------|---------|--------------------|
| Platform Reliability | `#platform-reliability` | Arjun Mehta |
| Database | `#team-database` | Kavya Nair |
| Payments | `#team-payments` | Rohan Desai |

All names in this document are fictional sample data.
