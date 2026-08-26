FROM node:20-slim
WORKDIR /app
ENV TZ=Asia/Shanghai
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 python3-pil python3-cairosvg fonts-noto-cjk fonts-wqy-zenhei \
		&& rm -rf /var/lib/apt/lists/*
EXPOSE 8080
CMD ["node", "server.js"]
