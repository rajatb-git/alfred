# Alfred in one container. Build from the repository root:
#   docker build -f deploy/Dockerfile -t alfred .
FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build \
  && pnpm --filter @alfred/server deploy --prod --legacy /app \
  && rm -rf /app/dist /app/web \
  && cp -r apps/server/dist /app/dist \
  && cp -r apps/web/dist /app/web

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app ./
ENV NODE_ENV=production DATA_DIR=/var/lib/alfred WEB_DIST=/app/web PORT=4111 HOST=0.0.0.0
RUN mkdir -p /var/lib/alfred && chown node:node /var/lib/alfred
USER node
VOLUME /var/lib/alfred
EXPOSE 4111
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:4111/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/index.js"]
