FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p backups && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["npm","start"]
