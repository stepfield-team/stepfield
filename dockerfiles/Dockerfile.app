FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV npm_config_store_dir="/pnpm/store"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.30.1 --activate
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs turbo.json ./
COPY apps/app/package.json ./apps/app/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/icons/package.json ./packages/icons/package.json
COPY packages/auth/package.json ./packages/auth/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/connectors/package.json ./packages/connectors/package.json
COPY packages/db/package.json ./packages/db/package.json
RUN --mount=type=cache,id=stepfield-pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --filter @stepfield/app...

COPY apps/app ./apps/app
COPY packages/ui ./packages/ui
COPY packages/icons ./packages/icons
COPY packages/auth ./packages/auth
COPY packages/contracts ./packages/contracts
COPY packages/connectors ./packages/connectors
COPY packages/db ./packages/db
ARG VITE_AUTH_URL="https://auth.stepfield.dev"
ARG VITE_API_URL="https://api.stepfield.dev"
ARG VITE_MCP_URL="https://api.stepfield.dev/mcp"
ARG VITE_WEB_URL="https://stepfield.dev"
ARG VITE_POSTHOG_KEY=""
ARG VITE_POSTHOG_HOST="https://eu.i.posthog.com"
ENV VITE_AUTH_URL=$VITE_AUTH_URL
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_MCP_URL=$VITE_MCP_URL
ENV VITE_WEB_URL=$VITE_WEB_URL
ENV VITE_POSTHOG_KEY=$VITE_POSTHOG_KEY
ENV VITE_POSTHOG_HOST=$VITE_POSTHOG_HOST
RUN pnpm --filter @stepfield/app build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NITRO_HOST=127.0.0.1
ENV NITRO_PORT=3210

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 stepfield

COPY --from=builder --chown=stepfield:nodejs /app/apps/app/.output ./apps/app/.output

USER stepfield
EXPOSE 3210
CMD ["node", "apps/app/.output/server/index.mjs"]
