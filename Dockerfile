FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000
EXPOSE 3000
# Starts in Demo mode with no secrets. Pass -e SARVAM_API_KEY=... for live voice.
CMD ["node", "server.js"]
