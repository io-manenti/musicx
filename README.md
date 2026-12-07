# MusicX — Material Design 3 Purple Hi-Res Music, M4B Audiobook and Video Player

A cross-platform music, `.m4b` audiobook and 4K/HD video player designed with Google Material Design 3 and Google Sans typography, pairing purple shades (`#7B1FA2`) harmonised with emerald green (`#00E676`).

Built with:

- **Mobile and Cross-Platform Frontend**: Expo SDK 56 (React Native) with `expo-audio`, `expo-video`, `expo-media-library` and `expo-file-system`.
- **Web Frontend and DSP Engine**: Minimalist Material Design 3 UI with a Web Audio API 64-bit float 5-Band Parametric Equaliser.
- **Backend**: Node.js + Express with HTTP 206 Partial Content range streaming.
- **Database**: Redis (sessions, bookmarks, playlists, directory configuration) + Offline NanoDB.
- **Deployment**: Docker Compose for Web (`http://localhost:8018`) and Dockerised EAS local build for Android APK (`./build_android.sh`).

## Features

- **Material Design 3 Purple and Emerald Aesthetic**:
  - App icon featuring a `#7B1FA2` purple circle with a beamed eighth musical note and `#00E676` accents.
  - Harmonised dark obsidian purple (`#0D0517`, `#170A29`, `#7B1FA2`, `#9C27B0`, `#CE93D8`) and emerald (`#00E676`, `#69F0AE`, `#00C853`) palette.
- **Universal Audio, M4B Audiobook and Video Playback**:
  - Plays `.mp3`, `.flac`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.alac`, `.aiff`, `.m4b` (audiobooks), `.mp4`, `.mkv`, `.webm`, `.mov` and `.m4v`.
  - **M4B Audiobook Engine**: Automatically saved resume position per file, chapter markers, custom timestamp bookmarks, `-15s` / `+30s` skip controls and `0.75x`–`2.0x` pitch-corrected playback speed.
- **100% Offline Android App with Memory and Directory Switcher**:
  - Works completely offline on Android with no mandatory login wall.
  - **All Android Memory Mode**: Scans device internal storage via Android MediaStore and standard media directories.
  - **Specific Directories Only Mode**: Switchable mode to scan for music, `.m4b` audiobooks and videos only in user-specified directories (via path input or the native Android folder picker).
- **High-Resolution Audio and Video Quality**:
  - 5-Band Parametric Equaliser (`60Hz`, `230Hz`, `910Hz`, `3.6kHz`, `14kHz`) + Preamp + Spatial presets (*Purple Studio*, *Bit-Perfect Lossless Flat*, *Emerald Sub-Bass*, *M4B Audiobook Vocal Clarity*, *4K Video Cinema Surround*).

## Quick Start

### Web Deployment via Docker

Configure your credentials in `.env` (for example `MUSICX_USER`, `MUSICX_PASSWORD` and `SESSION_SECRET`), then start the stack:

```bash
./run.sh
# or:
docker compose up -d --build
```

- Web App: `http://localhost:8018`
- Default credentials: set via `MUSICX_USER` and `MUSICX_PASSWORD` in `.env` (falls back to `iomanenti` / `change-me` for local development if unset).

### Build Android APK via Docker

```bash
./build_android.sh
```

Generates `musicx_YYYYMMDD.apk` in the project root using Docker and `eas build --platform android --profile production --local`.
