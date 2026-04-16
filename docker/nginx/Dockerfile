FROM nginx:1.27.5-alpine

RUN apk add --no-cache openssl

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY docker/nginx/entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh && mkdir -p /etc/nginx/ssl

EXPOSE 80 443

ENTRYPOINT ["/entrypoint.sh"]
