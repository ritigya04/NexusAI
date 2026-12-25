# Database runbook

Operational procedures for the primary PostgreSQL cluster used by checkout, orders and payments.

## Connection pool exhausted

Symptoms: requests fail with HTTP 503, and application logs show `QueuePool limit of size N overflow M reached`
or `pool timeout`. Latency rises sharply just before the errors start.

Mitigation:

1. Check for long-running transactions with `SELECT pid, now() - xact_start FROM pg_stat_activity ORDER BY 2 DESC;`
   and terminate any idle-in-transaction session older than 5 minutes.
2. Raise `DB_POOL_SIZE` from 10 to 30 for the checkout service and restart it.
3. Confirm the database `max_connections` (500) still exceeds the sum of all pool sizes.

Root causes seen before: a deploy that lowered `DB_POOL_SIZE`, a missing index causing slow queries, and a
traffic spike from a marketing campaign.

## Replication lag

If replica lag exceeds 30 seconds, read traffic must be moved to the primary with the `READ_FROM_PRIMARY=true`
flag. Investigate long-running queries on the replica first.

## Failover

Automatic failover promotes the standby in under 60 seconds. Applications reconnect automatically if they use
the cluster DNS name `pg-primary.internal` rather than an instance address.
