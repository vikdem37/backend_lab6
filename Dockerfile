FROM node:22-alpine

WORKDIR /usr/src/app

# layer with dependencies is rebuilt only when they change.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

USER node
EXPOSE 8080
CMD ["node", "main.js"]
