FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY --chmod=0444 service.mjs .
USER node
ENV LUME_CONTAINER=1 LUME_DB=/data/lume.sqlite
CMD ["node","service.mjs"]
