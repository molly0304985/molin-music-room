FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
COPY backend ./backend
COPY public ./public
COPY docs ./docs
COPY LICENSE.md LICENSE-STATUS.md ./
COPY --from=build /app/public/engine ./public/engine
RUN mkdir /app/data && chown -R node:node /app/data
USER node
ENV PATH="/opt/venv/bin:$PATH" GUITAR_HOST=0.0.0.0
EXPOSE 3072
CMD ["python", "backend/server.py"]
