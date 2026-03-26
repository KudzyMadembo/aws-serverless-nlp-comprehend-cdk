FROM node:20-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        awscli \
        bash \
        curl \
        jq \
        python3 \
        python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

COPY package*.json ./
RUN npm ci

COPY . .

ENV PATH="/workspace/node_modules/.bin:${PATH}"

CMD ["bash"]
