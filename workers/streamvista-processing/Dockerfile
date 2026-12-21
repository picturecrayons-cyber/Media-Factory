FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY workers/streamvista-processing/package.json ./package.json
RUN npm install --omit=dev
COPY workers/streamvista-processing/worker.ts ./worker.ts
COPY src/lib/bridge/mastering.ts ./src/lib/bridge/mastering.ts
ENV NODE_ENV=production
CMD ["node","--experimental-strip-types","worker.ts"]
