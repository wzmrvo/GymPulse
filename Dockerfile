# Multi-stage portable Docker image for GYMPULSE API (Node 22 Alpine)
# S2 target: AWS ECS/Fargate (ap-southeast-1) — identical Hono monolith code
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile || pnpm install

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @gympulse/shared build && pnpm --filter @gympulse/api build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=base /app/package.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/packages/shared ./packages/shared
COPY --from=base /app/apps/api ./apps/api

EXPOSE 8787
CMD ["node", "apps/api/dist/entry-node.js"]
