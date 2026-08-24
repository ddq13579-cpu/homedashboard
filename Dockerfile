FROM node:20-slim
WORKDIR /app
ENV TZ=Asia/Shanghai
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip python3 python3-pil fonts-noto-cjk fonts-wqy-zenhei \
		&& rm -rf /var/lib/apt/lists/*

RUN set -eux; \
		archive=/tmp/HarmonyOS-Sans.zip; \
		rm -rf /app/fonts "$archive"; \
		mkdir -p /app/fonts; \
		curl -fL --retry 5 --retry-all-errors --connect-timeout 20 \
			'https://github.com/huawei-fonts/HarmonyOS-Sans/raw/main/HarmonyOS%20Sans.zip' \
			-o "$archive"; \
		unzip -j "$archive" \
			'HarmonyOS Sans/HarmonyOS_Sans_SC/HarmonyOS_Sans_SC_Regular.ttf' \
			'HarmonyOS Sans/HarmonyOS_Sans_SC/HarmonyOS_Sans_SC_Medium.ttf' \
			'HarmonyOS Sans/HarmonyOS_Sans_SC/HarmonyOS_Sans_SC_Bold.ttf' \
			-d /app/fonts; \
		test -s /app/fonts/HarmonyOS_Sans_SC_Regular.ttf; \
		test -s /app/fonts/HarmonyOS_Sans_SC_Medium.ttf; \
		test -s /app/fonts/HarmonyOS_Sans_SC_Bold.ttf; \
		rm -f "$archive"
EXPOSE 8080
CMD ["node", "server.js"]
