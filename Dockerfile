# syntax=docker/dockerfile:1

# ---- build: typecheck, test, bundle client (vite) and server (esbuild)
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY src ./src
COPY scripts ./scripts
RUN npm test && npm run build

# ---- runtime: distroless, non-root, no shell, no npm, no node_modules
FROM gcr.io/distroless/nodejs24-debian13:nonroot
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY content ./content
COPY LICENSE ./
ENV NODE_ENV=production \
    PORT=8080 \
    STATIC_DIR=/app/dist/public \
    CONTENT_DIR=/app/content
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["dist/server.mjs"]
