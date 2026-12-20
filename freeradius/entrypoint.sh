#!/usr/bin/env bash
set -euo pipefail

RADDB="/etc/raddb"
DB_HOST="${RADIUS_DB_HOST:-${DB_HOST:-mariadb}}"
DB_PORT="${RADIUS_DB_PORT:-${DB_PORT:-3306}}"
DB_USER="${RADIUS_DB_USER:-${DB_USER:-root}}"
DB_PASSWORD="${RADIUS_DB_PASSWORD:-${DB_PASSWORD:-}}"
DB_NAME="${RADIUS_DB_NAME:-${DB_NAME:-isp_billing}}"

echo "[FreeRADIUS] Configuring SQL module for ${DB_HOST}:${DB_PORT}/${DB_NAME}..."

cat > "${RADDB}/mods-available/sql" <<EOF
sql {
    driver = "rlm_sql_mysql"
    dialect = "mysql"

    server = "${DB_HOST}"
    port = ${DB_PORT}
    login = "${DB_USER}"
    password = "${DB_PASSWORD}"
    radius_db = "${DB_NAME}"

    acct_table1 = "radacct"
    acct_table2 = "radacct"
    postauth_table = "radpostauth"
    authcheck_table = "radcheck"
    groupcheck_table = "radgroupcheck"
    authreply_table = "radreply"
    groupreply_table = "radgroupreply"
    usergroup_table = "radusergroup"
    client_table = "nas"

    delete_stale_sessions = yes
    read_clients = yes
    read_groups = yes
    read_profiles = yes

    pool {
        start = 5
        min = 4
        max = 32
        spare = 10
        uses = 0
        retry_delay = 30
        lifetime = 0
        idle_timeout = 60
    }

    \$INCLUDE \${modconfdir}/\${.:name}/main/\${dialect}/queries.conf
}
EOF

ln -sf "${RADDB}/mods-available/sql" "${RADDB}/mods-enabled/sql"

# Enable SQL in default and inner-tunnel virtual servers
for site in "${RADDB}/sites-available/default" "${RADDB}/sites-available/inner-tunnel"; do
    if [ -f "$site" ]; then
        sed -i 's/^\s*-sql$/\tsql/g' "$site"
    fi
done

echo "[FreeRADIUS] Waiting for MariaDB at ${DB_HOST}:${DB_PORT}..."
for i in $(seq 1 30); do
    if mariadb -h "${DB_HOST}" -P "${DB_PORT}" -u "${DB_USER}" ${DB_PASSWORD:+-p"${DB_PASSWORD}"} --skip-ssl -e "SELECT 1" "${DB_NAME}" >/dev/null 2>&1; then
        echo "[FreeRADIUS] MariaDB connection ready."
        break
    fi
    sleep 2
done

exec "$@"
