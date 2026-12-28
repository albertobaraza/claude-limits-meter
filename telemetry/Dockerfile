# The telemetry endpoint as Cloud Run runs it: Node and one file. See README.md.
FROM node:24-alpine
WORKDIR /app
COPY server.js ./
ENV NODE_ENV=production
USER node
CMD ["node", "server.js"]
