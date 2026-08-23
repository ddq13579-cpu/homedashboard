FROM node:20-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pil fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
EXPOSE 8080
CMD ["node", "server.js"]
