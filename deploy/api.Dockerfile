FROM node:24-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node server/*.js server/schema.sql ./
COPY --chown=node:node assets/menu.json /app/assets/menu.json
USER node
CMD ["node", "app.js"]
