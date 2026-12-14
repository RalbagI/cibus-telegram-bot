FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends util-linux ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 700 /state /keys \
    && touch /state/.init /keys/.init && chown node:node /state/.init /keys/.init
WORKDIR /app
COPY src/*.mjs ./src/
COPY scripts/run-locked.sh ./scripts/
USER node
ENV CIBUS_BOT_DATA=/state CIBUS_BOT_KEY=/keys/state.key
ENTRYPOINT ["/bin/sh", "scripts/run-locked.sh"]
CMD ["run"]
