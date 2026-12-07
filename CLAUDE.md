# CLAUDE.md

This file provides guidance when working with code in the `musicx` repository.

## Prerequisites

- Node.js 20+ and npm
- Docker and Docker Compose (for Redis, production Web container, and Android APK build via EAS)

## Commands

```bash
# Install dependencies across all workspaces (root, server, and mobile)
npm run install:all

# Local development (with Redis running):
docker run -d -p 6379:6379 redis:7-alpine
npm run dev                # backend (port 8018) + Expo web simultaneously
npm start                  # backend only (server/server.js on port 8018)
npm run start:web          # Expo app in web mode

# Production Web via Docker (exposes on http://localhost:8018)
./run.sh                   # or: docker compose up -d --build

# Android APK Build (local EAS build inside Docker)
./build_android.sh         # requires EXPO_TOKEN defined in .env
```

## Mandatory Formatting & Linting

Always run Biome after editing code:

```bash
npx @biomejs/biome check --write
```

## Architecture

Monorepo with npm workspaces (`server` and `mobile`), modeled after `notex`:

- **`server/`** — Express API (`server.js`) with Redis session persistence (`connect-redis`), HTTP 206 Range streaming for lossless audio, `.m4b` audiobooks, and 4K/HD videos, directory scanner (`all` memory vs `directories` mode), and Web Audio API 5-band parametric DSP frontend in `server/public/`.
- **`mobile/`** — Expo SDK 56 React Native app (`App.js`) using `expo-audio`, `expo-video`, `expo-media-library`, `expo-file-system`, and `expo-document-picker`. Runs 100% offline on Android, scanning device memory or user-configured specific directories.
- **Color Palette**: Material Design 3 purple shades centered on `#7B1FA2` harmonized with emerald green `#00E676` and their tonal shades.
