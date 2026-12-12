FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# The runtime uses Debian's ffmpeg; no binary download is needed from npm.
RUN npm ci --ignore-scripts
COPY app ./app
COPY lib ./lib
COPY public ./public
COPY shell ./shell
COPY scripts ./scripts
COPY server.js next.config.mjs ./
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/acoustics \
    && /opt/acoustics/bin/pip install --no-cache-dir praat-parselmouth==0.4.7 \
    && /opt/acoustics/bin/python -c "import parselmouth" \
    && ffmpeg -version
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    FFMPEG_PATH=/usr/bin/ffmpeg PYTHON_BIN=/opt/acoustics/bin/python \
    SPEECH_DATA_DIR=/data COOKIE_SECURE=1
COPY --from=build /app /app
EXPOSE 8787
CMD ["sh", "-c", "node scripts/check-deployment.mjs && exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p \"${PORT:-8787}\""]
