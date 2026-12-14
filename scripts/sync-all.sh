#!/bin/bash
set -e

echo "Generating Prisma Client..."
pnpm --filter @myself/database exec prisma generate

echo "Building shared package..."
pnpm --filter @myself/shared build

echo "Sync complete."
