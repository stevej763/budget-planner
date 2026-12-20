# syntax=docker/dockerfile:1

# ---- Build: compile the React app and bundle the server ----
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx vite build \
 && npx esbuild server/index.ts --bundle --platform=node --format=esm \
      --packages=external --outfile=build/server.js

# ---- Runtime: production dependencies only ----
FROM node:26-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5318 \
    BUDGET_DB_PATH=/data/budget.db
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/build ./build
COPY docker-entrypoint.sh /usr/local/bin/
RUN mkdir -p /data && chown node:node /data
EXPOSE 5318
# The entrypoint fixes /data's ownership if needed, then runs the app as the `node` user.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "build/server.js", "--serve-built"]
