# Stage 1: Build frontend static assets
FROM node:22-alpine AS web-builder
WORKDIR /build/web

COPY apps/web/package*.json ./
RUN npm ci

COPY apps/web/ ./
RUN npm run build

# Stage 2: Python backend + pre-built frontend
FROM python:3.13-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WEB_DIST_DIR=/app/web_dist \
    NEBULA_ENV_FILE=/app/data/.env \
    NEBULA_HOST=0.0.0.0 \
    NEBULA_PORT=8000 \
    NEBULA_NO_BROWSER=1

COPY apps/api/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/api/ ./
COPY --from=web-builder /build/web/dist ./web_dist

RUN mkdir -p /app/data/storage

VOLUME ["/app/data"]
EXPOSE 8000

CMD ["python", "launcher.py"]
