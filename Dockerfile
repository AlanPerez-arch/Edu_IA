FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm install
COPY . .
RUN npm run build
WORKDIR /app/server
EXPOSE 4000
CMD ["sh", "-c", "npm run migrate && npm run start"]
