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

# Copy source
COPY src/ ./src/
COPY iii-config.docker.yaml ./

# Create data directories
RUN mkdir -p data/files/source data/files/processed data/files/tmp data/state_store.db data/streams_store

EXPOSE 3111

CMD ["node_modules/.bin/motia-iii", "-c", "iii-config.docker.yaml"]
