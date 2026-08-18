# Pest Control Ops Platform

Operations platform for a pest-control company: customer → site → inspection → risk
assessment → quote → contract → visit scheduling → work order → field execution → materials →
review → report → invoice → collection → renewal. Full scope is documented in the original
operating manual the project was scoped from (not tracked in this repo).

**Status: Phase 1 — foundation.** Dark/light mode, English (default) + Arabic (secondary, RTL)
i18n, the design system, and a working connection to every piece of the backend stack
(Postgres, Redis, REST, GraphQL, WebSocket). None of the 15 business modules or the auth system
are built yet — see the roadmap below.

## Stack

- **Frontend** (`frontend/`): Next.js (App Router) + TypeScript, Tailwind, shadcn/ui, TanStack
  Query, React Hook Form + Zod, next-intl, next-themes.
- **Backend** (`backend/`): NestJS + TypeScript, REST (Swagger) + GraphQL, WebSocket, Prisma /
  PostgreSQL, Redis.

## Running locally

```bash
# 1. start Postgres + Redis
docker compose up -d

# 2. backend
cd backend
cp ../.env.example .env   # adjust if needed
pnpm install
pnpm prisma migrate dev
pnpm dev                  # http://localhost:4000

# 3. frontend (separate terminal)
cd frontend
pnpm install
pnpm dev                  # http://localhost:3000
```

Backend exposes: `GET /health`, Swagger UI at `/api/docs`, GraphQL playground at `/graphql`,
WebSocket `ping`→`pong` on the `/realtime` namespace.

## Roadmap

1. ~~Foundation~~ — theming, i18n, design system, stack wiring (this phase).
2. Auth — JWT access/refresh, RBAC guards, audit-log interceptor, OTP + rate limiting via Redis.
3. Core domain: customers → sites → inspections → risk assessment → quotes → contracts.
4. Scheduling, work orders, the phone-first technician flow.
5. Materials/pesticides, warehouses, equipment/vehicles.
6. Complaints/quality, invoicing/collection.
7. Reports, admin dashboard aggregation, renewal reminders + inventory-expiry alerts.
