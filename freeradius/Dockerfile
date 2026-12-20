FROM freeradius/freeradius-server:latest-alpine

RUN apk add --no-cache mariadb-client mariadb-connector-c bash

COPY entrypoint.sh /usr/local/bin/freeradius-entrypoint.sh
RUN chmod +x /usr/local/bin/freeradius-entrypoint.sh

EXPOSE 1812/udp 1813/udp

ENTRYPOINT ["/usr/local/bin/freeradius-entrypoint.sh"]
CMD ["radiusd", "-f"]
