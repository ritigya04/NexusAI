# Postmortem: checkout latency spike

## Summary

For 42 minutes checkout p95 latency rose from 300 ms to 9 seconds and 4% of payments failed with
`PAY_TIMEOUT_504`.

## Timeline

- 14:02 Deploy of payments-service v2.14 completes.
- 14:05 Alert: checkout p95 latency above 2 seconds.
- 14:20 On-call finds that v2.14 removed the `Idempotency-Key` header, so failed charges were no longer retried.
- 14:44 Rollback with `make rollback SERVICE=payments-service`; latency recovers.

## Root cause

A refactor of the HTTP client dropped the `Idempotency-Key` header. Without it the retry policy skipped every
charge, so processor timeouts surfaced directly to customers.

## Action items

- Add a contract test asserting the header is present on every charge request.
- Alert on the `PAY_TIMEOUT_504` rate, not only on latency.
