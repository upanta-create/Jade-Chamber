# Jade Chamber — Enterprise GitOps & DevSecOps Platform

> A production-grade, cloud-native multi-vendor e-commerce platform built with Next.js 15, PostgreSQL, Prisma ORM, and Redis distributed caching. Automated with declarative GitOps via ArgoCD, canary progressive delivery with automated Prometheus rollback via Argo Rollouts, and a comprehensive 5-tier Shift-Left DevSecOps security pipeline.

[![CI/CD](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-2088FF?logo=github-actions)](https://github.com/upanta-create/Jade-Chamber/actions)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?logo=docker)](https://hub.docker.com)
[![Kubernetes](https://img.shields.io/badge/Kubernetes-Kustomize-326CE5?logo=kubernetes)](https://kubernetes.io)
[![ArgoCD](https://img.shields.io/badge/Argo_CD-GitOps-EF7B4D?logo=argo)](https://argo-cd.readthedocs.io)
[![Argo Rollouts](https://img.shields.io/badge/Argo_Rollouts-Canary-FF6B6B?logo=argo)](https://argoproj.github.io/argo-rollouts/)
[![Redis](https://img.shields.io/badge/Redis-Cache--Aside-DC382D?logo=redis)](https://redis.io)
[![Prometheus](https://img.shields.io/badge/Prometheus-Metrics-E6522C?logo=prometheus)](https://prometheus.io)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                    Kubernetes Cluster                       │
│                                                             │
│       GitHub Webhook / Git Commit (Single Source of Truth)   │
│                             │                               │
│                             ▼                               │
│                    ┌──────────────────┐                     │
│                    │ ArgoCD Controller│                     │
│                    └────────┬─────────┘                     │
│                             │ Pull Sync & Self-Heal         │
│                             ▼                               │
│                    ┌──────────────────┐                     │
│                    │   Argo Rollouts  │ ◄── Nginx Ingress   │
│                    └───┬──────────┬───┘                     │
│            10% Canary  │          │  90% Stable             │
│                        ▼          ▼                         │
│                 ┌──────────┐ ┌──────────┐                   │
│                 │Canary Pod│ │Stable Pod│                   │
│                 └────┬─────┘ └────┬─────┘                   │
│                      │            │                         │
│                      ▼            ▼                         │
│           ┌──────────────────────────────────┐              │
│           │   Redis Distributed Cache        │              │
│           │   (Sub-5ms Cache-Aside Layer)    │              │
│           └────────────────┬─────────────────┘              │
│                            │                                │
│                            ▼                                │
│           ┌──────────────────────────────────┐              │
│           │  PostgreSQL 16 + Prisma ORM      │              │
│           │  (Relational E-Commerce Schema)  │              │
│           └──────────────────────────────────┘              │
│                            │                                │
│       Metrics Scrape       ▼                                │
│  ┌────────────────────┐  ┌──────────────────┐               │
│  │Prometheus Operator ├──┤AnalysisTemplate  │ (Auto-Rollback│
│  │ (/api/metrics)     │  │ (Error/Latency)  │  if err > 1%) │
│  └────────────────────┘  └──────────────────┘               │
└─────────────────────────────────────────────────────────────┘
```

---

## Key Features & Engineering Decisions

| Feature | Implementation | Keywords |
|---------|---------------|----------|
| **Declarative GitOps** | Pull-based continuous sync via ArgoCD with automated self-healing and drift detection | ArgoCD, GitOps, Kubernetes |
| **Progressive Canary Delivery** | Argo Rollouts with automated traffic shifting (10% → 30% → 100%) and instant rollback | Canary, Argo Rollouts, Traffic Management |
| **Metric-Driven Analysis** | Real-time Prometheus `AnalysisTemplate` monitoring live `http_requests_total` success rate and `http_request_duration_seconds` p95 latency | Prometheus, SLO, Automated Rollback |
| **Distributed Caching** | Redis Cache-Aside over TCP (RESP2) with `SCAN` invalidation, LRU eviction, and graceful in-memory fallback | Redis, Cache-Aside, Performance |
| **Relational Data Modeling** | PostgreSQL 16 schema mapped via Prisma ORM for vendors, products, addresses, and orders | PostgreSQL, Prisma ORM, Relational DB |
| **Zero-Downtime Migrations** | Automated database migrations executed via Kubernetes `initContainer` before pod promotion | Database Migrations, Zero-Downtime, K8s |
| **Shift-Left DevSecOps** | 5-stage hard-fail pipeline: SAST (Semgrep), SCA (Trivy FS), Secrets (Gitleaks), IaC (Checkov), Container CVE (Trivy) | DevSecOps, Trivy, Semgrep, Checkov |
| **Non-Root Hardened Containers** | Multi-stage Alpine Docker build with unprivileged runtime user (UID 1001) for CIS compliance | Docker, CIS Benchmark, Container Hardening |
| **Environment Overlays** | Declarative Kustomize overlays for staging and production environments (`base`, `staging`, `prod`) | Kustomize, Multi-Environment, Infrastructure |
| **Observability & RED Metrics** | Custom Prometheus exposition endpoint (`/api/metrics`) exposing cache hit/miss and HTTP counters | Prometheus, RED Metrics, SRE |
| **Health Probes & Telemetry** | `/api/health` (plus `?probe=readiness` returning `503` on DB loss) probing PostgreSQL + Redis latency and pod metadata | Health Probes, Liveness, Readiness |
| **Multi-Vendor Storefront** | Next.js 15 App Router with vendor dashboards, catalog search, cart operations, and INR pricing | Next.js 15, React 19, E-Commerce |

---

## Tech Stack

### Application
- **Frontend & Server**: Next.js 15 (App Router), React 19, Lucide React
- **Styling**: Tailwind CSS, CSS Modules
- **State & Architecture**: React Context API, Server Components, API Route Handlers

### Data & Caching
- **Database**: PostgreSQL 16, Prisma ORM
- **Cache**: Redis 7 (Cache-Aside pattern, TTL invalidation, graceful fallback)
- **Database Tooling**: Adminer database management UI

### Security & DevSecOps
- **SAST**: Semgrep static code analysis (OWASP Top 10)
- **Secret Scanning**: Gitleaks git repository inspection
- **SCA**: Trivy dependency vulnerability scanner
- **IaC Scanning**: Checkov Kubernetes CIS benchmarks
- **Container Scanning**: Trivy container image CVE analysis

### DevOps & Infrastructure
- **Containers**: Docker, Docker Compose (multi-stage production builds)
- **GitOps CD**: ArgoCD (declarative staging & prod applications)
- **Progressive Delivery**: Argo Rollouts (canary deployments with Prometheus metrics analysis)
- **Configuration Management**: Kustomize overlays (`base/`, `overlays/staging/`, `overlays/prod/`)
- **Monitoring**: Prometheus (`/api/metrics` text format exposition)
- **CI/CD**: GitHub Actions (5-gate DevSecOps & automated image publishing)

---

## Getting Started

### Quick Start with Docker Compose

```bash
# Clone and start the local environment (App, PostgreSQL 16, Adminer)
git clone https://github.com/upanta-create/Jade-Chamber.git
cd Jade-Chamber
docker compose up --build -d
```

| Service | URL |
|---------|-----|
| Next.js Application | http://localhost:3000 |
| Adminer DB Manager | http://localhost:8080 |
| Health & Diagnostics | http://localhost:3000/api/health |
| Prometheus Metrics | http://localhost:3000/api/metrics |

### Manual Local Development

```bash
# Install dependencies
npm install

# Generate Prisma Client & seed database
npx prisma generate
node prisma/seed.js

# Run Next.js in development
npm run dev
```

---

## API Reference

| Method | Endpoint | Auth | Rate Limit | Description |
|--------|----------|------|-----------|-------------|
| `POST` | `/api/auth/token` | — | — | Issue HS256 JWT + HttpOnly cookie for seller/admin access |
| `GET` | `/api/health` | — | — | Health probe (`?probe=readiness` for K8s), DB + Redis latency & pod telemetry |
| `GET` | `/api/metrics` | — | — | Live Prometheus RED metrics (`http_requests_total`, latency histogram) & cache stats |
| `GET` | `/api/products` | — | — | List products with Redis Cache-Aside & category filter |
| `POST` | `/api/products` | Bearer JWT / API Key | — | Create product (fails closed with `503` on DB error) and invalidate Redis cache |
| `PUT` | `/api/products` | Bearer JWT / API Key | — | Update product details (owner/admin RBAC) and purge cached keys |
| `DELETE` | `/api/products?id=` | Bearer JWT / API Key | — | Delete product (transactional cleanup) and clean cached records |
| `GET` | `/api/orders` | — | — | Fetch customer and store orders |
| `POST` | `/api/orders` | — | — | Create order transaction and line items |

---

## Observability

### Prometheus Metrics (`/api/metrics`)
- `http_requests_total` — Live per-route HTTP request counter partitioned by method, route, and status
- `http_request_duration_seconds_bucket` — Request latency histogram (`5ms`–`5s`) for canary p95 evaluation
- `gocart_redis_cache_hits_total` / `gocart_redis_cache_misses_total` — Cache-Aside hit/miss telemetry
- `gocart_db_up` / `gocart_redis_up` — Live PostgreSQL and Redis dependency gauges
- `gocart_active_products_total` / `gocart_active_vendors_total` / `gocart_orders_processed_total` — Domain inventory & order gauges
- `nodejs_heap_used_bytes` — Node.js runtime process heap memory consumption

### Technical & Cloud Support Runbook
See [SUPPORT_RUNBOOK.md](./SUPPORT_RUNBOOK.md) for `401`/`403`/`503` API triage, canary `AnalysisRun` debugging, `initContainer` migration checks, and Redis fallback diagnostics.

### Canary Analysis Rules (`k8s/base/analysis-template.yaml`)
- `SuccessRate` — HTTP success rate >= 99% evaluated over rolling observation intervals
- `LatencyThreshold` — p95 request latency <= 500ms before advancing traffic allocation
- `AutomatedRollback` — Instant rollouts abortion and 100% traffic redirect on degradation

---

## Kubernetes & GitOps Deployment

### Deploy Kustomize Base Manifests

```bash
# Deploy base resources (Rollout, Services, ConfigMap, Ingress, AnalysisTemplate)
kubectl apply -k k8s/base
```

### Deploy Environment Overlays

```bash
# Deploy to Staging environment
kubectl apply -k k8s/overlays/staging

# Deploy to Production environment
kubectl apply -k k8s/overlays/prod
```

### ArgoCD GitOps Applications

```bash
# Register Staging GitOps Application
kubectl apply -f argocd/application-staging.yaml

# Register Production GitOps Application
kubectl apply -f argocd/application-prod.yaml
```

---

## Environment Variables

| Variable | Location | Description |
|----------|----------|-------------|
| `DATABASE_URL` | `.env` | PostgreSQL connection string (`postgresql://...`) |
| `REDIS_URL` | `.env` | Redis connection URL (`redis://localhost:6379`) |
| `NEXT_PUBLIC_APP_VERSION` | `.env` | Semantic application release version (e.g., `v1.0.0`) |
| `NEXT_PUBLIC_ENV` | `.env` | Target runtime environment (`development`, `staging`, `production`) |
| `NEXT_PUBLIC_CURRENCY_SYMBOL` | `.env` | Display currency symbol (`₹`) |

---

## License

MIT — Built by [upanta-create](https://github.com/upanta-create)
