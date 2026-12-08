# Phase 2 - Infrastructure

MarketSphere uses PostgreSQL as its primary database
and Redis for caching and future background jobs.

PostgreSQL includes pgvector support for AI retrieval.

## Local services

| Service | Port |
|---------|------|
| API | 5010 |
| PostgreSQL | 5443 |
| Redis | 6383 |

## Start infrastructure

docker compose up -d --wait

## Database setup

cd apps/backend
npm run db:migrate
npm run db:generate

## Start backend

npm run dev:api

## Testing

npm run test:api
npm run build:api

## Health endpoints

GET /health
GET /ready

The readiness endpoint checks database and Redis
availability before reporting the service as ready.

Local database and Redis ports are bound to localhost.
Production security and deployment will be configured
in later phases.
