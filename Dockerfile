# Stage 1: Build frontend (Vite) and server bundle (esbuild -> dist/server.cjs)
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run build && \
    test -f dist/index.html && \
    test -f dist/server.cjs && \
    test -d dist/pdfjs/cmaps && \
    ! grep -q 'require("vite")' dist/server.cjs

# Stage 2: Minimal production runtime (no devDependencies, non-root user)
FROM node:24-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

RUN mkdir -p /app/.data && chown -R node:node /app/.data

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const port = process.env.PORT || 8080; fetch('http://127.0.0.1:' + port + '/api/health').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"

CMD ["node", "dist/server.cjs"]
