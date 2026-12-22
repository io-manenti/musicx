# Dockerfile for MusicX
# Follows the same architecture as Notex

FROM node:20-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/server

# Copy package files first for better caching
COPY server/package*.json ./

# Install production dependencies
RUN npm install --only=production --no-audit --no-progress

# Copy server files
COPY server/server.js ./server.js

# Copy public directory
COPY server/public ./public

# Copy initial DB seed dump (restored automatically when DB is empty)
COPY db ./db

# Create web and media directories
RUN mkdir -p web media

# Environment variables
ENV NODE_ENV=production
ENV PORT=8018

EXPOSE 8018

CMD ["node", "server.js"]
