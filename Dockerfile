FROM node:22-slim

# Install ffmpeg so uploaded audio is normalized to 16kHz mono FLAC before ASR,
# eliminating VBR MP3 frame/sample-rate drift across 3-7 minute tracks.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package manifests first for layer caching
COPY package*.json ./
RUN npm ci

# Copy application source
COPY tsconfig.base.json ./
COPY shared ./shared
COPY client ./client
COPY server ./server

# Build production client & server
RUN npm run build && npm prune --omit=dev

# Hugging Face Spaces runs containers as UID 1000
RUN mkdir -p /app/workspace && chown -R 1000:1000 /app
USER 1000

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

CMD ["npm", "start"]
