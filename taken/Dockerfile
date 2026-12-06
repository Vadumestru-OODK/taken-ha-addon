ARG BUILD_FROM
FROM $BUILD_FROM
RUN apk add --no-cache nodejs
WORKDIR /app
COPY server.js ./
COPY web ./web
ENV PORT=8080
CMD ["node", "/app/server.js"]
