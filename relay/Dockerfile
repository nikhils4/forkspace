FROM node:22-alpine
WORKDIR /app
COPY package.json relay.mjs ./
RUN npm install --omit=dev --no-audit --no-fund
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "relay.mjs"]
