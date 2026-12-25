# Payments API

Internal reference for the `payments-service` HTTP API used by checkout. Owner: Payments team.

## Authentication

All requests require a service token in the `Authorization: Bearer` header. Tokens are issued by the
internal auth service and expire after 60 minutes. A request with an expired token returns HTTP 401 with
error code `AUTH_TOKEN_EXPIRED`; clients must refresh the token and retry once.

## Retries

The payments client retries failed requests with exponential backoff and full jitter.

- `max_retry_attempts` defaults to 5.
- The base delay is 200 ms and the maximum delay is 5 seconds.
- Retries apply only to idempotent requests. Every charge request must carry an `Idempotency-Key` header,
  otherwise it is never retried.

## Error codes

| Code | Meaning | Retry? |
| --- | --- | --- |
| `ERR_CARD_DECLINED` | The issuing bank declined the card. | No |
| `ERR_INSUFFICIENT_FUNDS` | The card has insufficient funds. | No |
| `PAY_TIMEOUT_504` | The upstream card processor timed out. | Yes |
| `PAY_RATE_LIMITED_429` | We exceeded the processor's rate limit. | Yes, after the `Retry-After` delay |

## Timeouts

The client timeout for `/v1/charges` is 10 seconds. The processor itself may take up to 8 seconds, so do
not lower the client timeout below 9 seconds.
