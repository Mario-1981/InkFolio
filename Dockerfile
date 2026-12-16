# syntax=docker/dockerfile:1.7

# =========================================================
# Stage 1: Build Frontend (Vite) & Bundle Backend (esbuild)
# =========================================================
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

COPY index.html tsconfig.json vite.config.ts server.ts ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN npm run build && \
    npx esbuild server.ts \
      --bundle \
      --platform=node \
      --target=node22 \
      --format=esm \
      --packages=external \
      --outfile=dist-server/server.mjs && \
    node -e "const fs = require('node:fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); const keep = ['@noble/post-quantum', '@simplewebauthn/server', 'dotenv', 'express', 'mysql2', 'qrcode', 'ws']; const dependencies = Object.fromEntries(keep.map((k) => [k, p.dependencies[k]])); fs.writeFileSync('package.runtime.json', JSON.stringify({ name: p.name, version: p.version, private: true, type: p.type, dependencies }, null, 2));"

# =========================================================
# Stage 2: Minimal Alpine Production Runtime
# =========================================================
FROM node:22-alpine AS runner

LABEL org.opencontainers.image.title="InkFolio" \
      org.opencontainers.image.description="Kollaborative, selbst hostbare Notizbuch-Webanwendung auf Basis von Alpine Linux" \
      org.opencontainers.image.licenses="MIT"

RUN apk add --no-cache tini su-exec shadow tzdata

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    PUID=1000 \
    PGID=1000 \
    TZ=Europe/Berlin

# Install only the backend runtime dependencies (frontend is pre-built in ./dist)
COPY --from=builder /app/package.runtime.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && \
    npm cache clean --force

# Copy built frontend and bundled backend from builder stage
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Install entrypoint that applies TZ, PUID, and PGID before dropping root privileges
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && \
    chmod +x /usr/local/bin/docker-entrypoint.sh

# Create persistent data directory (SQLite DB + local folder storage)
RUN mkdir -p /app/data && \
    chown -R node:node /app

EXPOSE 3000

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist-server/server.mjs"]
