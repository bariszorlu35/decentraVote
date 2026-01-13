#
# NOTE:
# Some networks intermittently fail to fetch Docker Hub metadata for specific tags (e.g. node:20-alpine).
# Keep the base image overridable so we can switch to another Node 20 variant without changing the file.
#
# Default to a Docker Hub mirror to avoid intermittent `registry-1.docker.io` 502/Bad Gateway issues.
# You can override at build time via `--build-arg NODE_IMAGE=...` (Compose uses the `NODE_IMAGE` env var).
ARG NODE_IMAGE=public.ecr.aws/docker/library/node:20-alpine
FROM ${NODE_IMAGE}

WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY backend/ ./
COPY contracts/ /app/contracts/

EXPOSE 3000

CMD ["node", "src/index.js"]


