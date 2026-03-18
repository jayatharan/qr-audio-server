FROM python:3.12-bookworm

# Install Node.js 20, ffmpeg
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Install pnpm
RUN npm install -g pnpm

# Install uv
RUN curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh

WORKDIR /app

# Install Node dependencies
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Install Python dependencies
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

# Install iii engine and CLI from the official release installer
RUN curl -fsSL https://install.iii.dev/iii/main/install.sh \
    | BIN_DIR=/usr/local/bin sh -s -- --no-cli

# Copy source
COPY src/ ./src/
COPY iii-config.docker.yaml ./

# Build the Node worker bundle used by the iii engine config
RUN node_modules/.bin/motia-iii dev

# Create data directories
RUN mkdir -p data/files/source data/files/processed data/files/tmp data/state_store.db data/streams_store

EXPOSE 3111

CMD ["iii", "-c", "iii-config.docker.yaml"]
