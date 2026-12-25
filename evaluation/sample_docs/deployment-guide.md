# Deployment guide

How services are deployed to production.

## Strategy

Services deploy with a blue-green strategy. The new version (green) starts next to the current one (blue) and
receives traffic only after its readiness probe at `/health/ready` returns 200 for 60 consecutive seconds.

## Rollback

To roll back, run `make rollback SERVICE=<name>`. This switches the load balancer back to the previous (blue)
version within about 30 seconds. Database migrations are not reverted automatically: if the failed release
ran a migration, follow the migration's documented downgrade step before rolling back.

Rollback is mandatory when the error rate stays above 2% for 5 minutes after a deploy.

## Common deploy failures

- `CrashLoopBackOff`: the container exits on startup. The most common cause is a missing environment variable;
  check the pod logs for `KeyError` or `missing environment variable`.
- `ImagePullBackOff`: the image tag does not exist in the registry. Check the CI pipeline published it.
- Readiness probe failures: the service started but a dependency (database, Qdrant, Redis) is unreachable.

## Change freeze

No production deploys between 18:00 Friday and 09:00 Monday, except emergency fixes approved by the on-call lead.
