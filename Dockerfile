# PlanVizyon: arayüz + API tek konteynerde (http://localhost:8000)
#   docker compose up --build
# Yerel yapay zekâ (RENDER_MODEL=local) bu imajda yok: GPU'lu imaj ayrı hazırlanmalı (README).

# 1) Arayüzü derle
FROM node:24-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# frontend/.env imaja girmez (.dockerignore): derlenmiş arayüz API'ye aynı adresten (göreli /api/...) gider
RUN npm run build

# 2) API + derlenmiş arayüz
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    DATA_DIR=/data STATIC_DIR=/app/static RENDER_MODEL=mock
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=web /web/dist ./static
RUN useradd --create-home planvizyon && mkdir -p /data && chown planvizyon /data
USER planvizyon
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
