# syntax=docker/dockerfile:1.7

# =========================================================
# Stage 1: Build Frontend (Vite) & Bundle Backend (esbuild)
# =========================================================
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY index.html tsconfig.json vite.config.ts server.ts ./
COPY src ./src
COPY server ./server

RUN npm run build && \
    npx esbuild server.ts \
      --bundle \
      --platform=node \
      --target=node22 \
      --format=esm \
      --packages=external \
      --outfile=dist-server/server.mjs

# =========================================================
# Stage 2: Minimal Alpine Production Runtime
# =========================================================
FROM node:22-alpine AS runner

LABEL org.opencontainers.image.title="InkFolio" \
      org.opencontainers.image.description="Kollaborative, selbst hostbare Notizbuch-Webanwendung auf Basis von Alpine Linux" \
      org.opencontainers.image.licenses="MIT"

RUN apk add --no-cache tini

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

# Install only runtime dependencies (no TypeScript/tsx/esbuild in final image)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && \
    npm cache clean --force

# Copy built frontend and bundled backend from builder stage
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Create persistent data directory (SQLite DB + local folder storage) and drop privileges
RUN mkdir -p /app/data && \
    chown -R node:node /app

USER node

EXPOSE 3000

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist-server/server.mjs"]
