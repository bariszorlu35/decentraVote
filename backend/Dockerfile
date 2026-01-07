FROM node:20-alpine

WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY backend/ ./
COPY contracts/ /app/contracts/

EXPOSE 3000

CMD ["node", "src/index.js"]


