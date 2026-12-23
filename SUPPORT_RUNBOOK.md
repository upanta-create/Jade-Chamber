# Technical & Cloud Support Runbook — Jade Chamber (Next.js + PostgreSQL + Argo Rollouts)

> Incident triage and diagnostic guide for **Technical Support** and **Cloud Support Engineers** operating Jade Chamber across Docker Compose, Kubernetes, ArgoCD, PostgreSQL/Prisma, and Redis.

---

## 1. Quick Health & Telemetry Checks

| Check | Endpoint / Command | Expected Result |
|-------|--------------------|-----------------|
| Liveness | `GET /api/health` | `200 OK`, `dependencies.database.status: "connected"` |
| Readiness | `GET /api/health?probe=readiness` | `200 OK` if PostgreSQL up; `503` if PostgreSQL unreachable |
| Prometheus Metrics | `GET /api/metrics` | Live `http_requests_total`, `http_request_duration_seconds_bucket`, `gocart_db_up`, `gocart_redis_up` |
| Argo Rollout State | `kubectl argo rollouts get rollout gocart-app -n gocart-prod` | Canary weight, `AnalysisRun` status, pod revisions |
| ArgoCD Sync State | `kubectl get applications -n argocd` | `Synced` and `Healthy` |

---

## 2. Common Support Scenarios

### Scenario 1: Product Create / Update / Delete Returns `401`, `403`, or `503`
* **`401 Unauthorized`**: Caller omitted `Authorization: Bearer <jwt>`, `x-api-key`, or `gocart_token` cookie. Issue a token via `POST /api/auth/token` or verify `JWT_SECRET` matches across replicas.
* **`403 Forbidden`**: Caller's role is `customer` instead of `seller`/`admin`, or a `seller` attempted to mutate another store's product (`storeId` mismatch).
* **`503 Service Unavailable` (`DB_WRITE_FAILED`)**: PostgreSQL is unreachable or timed out. Verify `DATABASE_URL` secret, PostgreSQL service health, and Prisma migration state (`npx prisma migrate status`). Mutations fail loudly rather than returning false success.

### Scenario 2: Catalog `GET /api/products` Shows `degraded: true` / `X-Data-Source: Static-Fallback`
* PostgreSQL read failed, so the storefront served static catalog fallback to keep browsing available.
* Inspect pod logs and `GET /api/health?probe=readiness` to diagnose PostgreSQL connectivity (`P1001` / connection pool exhaustion).

### Scenario 3: Canary Deployment Automatically Rolled Back
* `AnalysisTemplate` (`gocart-success-rate`) monitors:
  1. `http_requests_total{service="gocart", status!~"5.*"}` success rate `>= 99%`
  2. `http_request_duration_seconds_bucket{service="gocart"}` p95 latency `<= 500ms`
* Check the failed `AnalysisRun` and compare canary pod logs against stable:
  ```bash
  kubectl get analysisrun -n gocart-prod
  kubectl describe analysisrun <name> -n gocart-prod
  ```

### Scenario 4: InitContainer (`db-migrate`) Stuck Before Pod Startup
* `rollout.yaml` runs `npx prisma migrate deploy` in an `initContainer` before traffic shifts.
* Inspect init container logs:
  ```bash
  kubectl logs <pod-name> -c db-migrate -n gocart-prod
  ```
* Verify `prisma/migrations/` is present in the container image and PostgreSQL accepts connections from the pod's namespace.

### Scenario 5: Cache Not Updating or Redis Fallback Active
* Check `/api/health` -> `dependencies.cache`: if `mode: "in-memory-fallback"`, verify `REDIS_URL` (`redis://gocart-redis:6379` or overlay-prefixed service name) and check `kubectl get svc -n <namespace>`.
