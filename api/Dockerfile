# Build context: repository root  (docker build -f api/Dockerfile .)

# 1) front end
FROM node:22-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# 2) API + built front end
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev
COPY api/src ./src
COPY --from=frontend /frontend/dist ./public
USER node
CMD ["node", "src/server.js"]
