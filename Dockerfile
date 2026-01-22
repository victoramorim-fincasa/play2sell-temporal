# Build stage - using slim (Debian) for glibc compatibility with Temporal SDK
FROM node:20-slim AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install all dependencies (including devDependencies for build)
RUN npm ci --include=dev

# Copy source code
COPY . ./

# Build TypeScript
RUN npx -p typescript tsc

# Production stage - must use glibc-based image for Temporal native bindings
FROM node:20-slim AS runner

# Install CA certificates for TLS connections to Temporal Cloud
# Using --no-install-recommends to keep image small
# Cleaning up apt cache to reduce image size
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy built files and production dependencies from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

# Set environment
ENV NODE_ENV=production

# Run worker
CMD ["node", "dist/worker.js"]