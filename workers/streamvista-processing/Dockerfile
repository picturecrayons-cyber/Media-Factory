FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY workers/streamvista-processing/package.json workers/streamvista-processing/package-lock.json ./workers/streamvista-processing/
RUN cd workers/streamvista-processing && npm ci --omit=dev
COPY workers/streamvista-processing/ ./workers/streamvista-processing/
COPY src/lib/bridge/mastering.ts ./src/lib/bridge/mastering.ts
WORKDIR /app/workers/streamvista-processing
ENV NODE_ENV=production
CMD ["node","--experimental-strip-types","worker.ts"]
