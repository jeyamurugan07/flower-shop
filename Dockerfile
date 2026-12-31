FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run phase3:compile && npm run build \
 && sed -e '/import type/d' -e 's/const nextConfig: NextConfig/const nextConfig/' next.config.ts > /tmp/next.config.mjs

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /tmp/next.config.mjs ./next.config.mjs
COPY --from=builder /app/build/phase3 ./build/phase3
RUN mkdir -p /data/uploads /app/.next/cache && chown -R node:node /app/.next /data/uploads
USER node
EXPOSE 3000
CMD ["sh","-c","node build/phase3/scripts/deploy-check.js && exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000"]
