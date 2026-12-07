#!/bin/bash
set -e

# Ensure .env exists so docker compose doesn't fail
if [ ! -f .env ]; then
  touch .env
fi

echo "Dropping orphaned containers from previous runs..."
docker compose down --remove-orphans

# Clean up docker volumes
echo "Cleaning up docker volumes..."
docker volume prune -f

echo "Building and starting the app..."
docker compose up --build --remove-orphans --detach
