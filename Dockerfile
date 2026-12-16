# WebCinema — Node.js runtime (works on any Docker host, incl. Hugging Face Spaces)
# HF Spaces: the app must listen on port 7860 (set via PORT below).
FROM node:20-alpine

WORKDIR /app

# Install dependencies first for better layer caching
COPY package*.json ./
RUN npm install --omit=dev

# Copy the rest of the app
COPY . .

# Hugging Face Spaces expects the app on port 7860
ENV PORT=7860 \
    NODE_ENV=production

EXPOSE 7860

CMD ["npm", "start"]
