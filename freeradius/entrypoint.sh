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
    group_attribute = "SQL-Group"
    sql_user_name = "%{User-Name}"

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

# Configure and enable sqlippool for dynamic RADIUS IP Pool allocation (radippool)
cat > "${RADDB}/mods-available/sqlippool" <<EOF
sqlippool {
    sql_module_instance = "sql"
    dialect = "mysql"
    ippool_table = "radippool"
    lease_duration = 3600
    attribute_name = Framed-IP-Address
    pool_name = Pool-Name
    pool_key = "%{%{Calling-Station-Id}:-%{User-Name}}"

    messages {
        exists = "Existing IP: %{reply:\${..attribute_name}} (did %{Called-Station-Id} cli %{Calling-Station-Id} user %{User-Name})"
        success = "Allocated IP: %{reply:\${..attribute_name}} from %{control:\${..pool_name}} (did %{Called-Station-Id} cli %{Calling-Station-Id} user %{User-Name})"
        clear = "Released IP %{Framed-IP-Address} (did %{Called-Station-Id} cli %{Calling-Station-Id} user %{User-Name})"
        failed = "IP Allocation FAILED from %{control:\${..pool_name}} (did %{Called-Station-Id} cli %{Calling-Station-Id} user %{User-Name})"
        nopool = "No \${..pool_name} defined (did %{Called-Station-Id} cli %{Calling-Station-Id} user %{User-Name})"
    }

    \$INCLUDE \${modconfdir}/sql/ippool/\${dialect}/queries.conf
}
EOF

ln -sf "${RADDB}/mods-available/sqlippool" "${RADDB}/mods-enabled/sqlippool"

# Enable SQL and sqlippool in default and inner-tunnel virtual servers
for site in "${RADDB}/sites-available/default" "${RADDB}/sites-available/inner-tunnel"; do
    if [ -f "$site" ]; then
        sed -i 's/^\s*-sql$/\tsql/g' "$site"
    fi
done

# Explicitly inject sqlippool into accounting {} and post-auth {} of sites-available/default
if [ -f "${RADDB}/sites-available/default" ]; then
    if ! grep -qE '^[[:space:]]*sqlippool[[:space:]]*$' "${RADDB}/sites-available/default"; then
        awk '
            /^[[:space:]]*accounting[[:space:]]*\{/ { print; print "\t\tsqlippool"; next }
            /^[[:space:]]*post-auth[[:space:]]*\{/ { print; print "\t\tsqlippool"; next }
            { print }
        ' "${RADDB}/sites-available/default" > "${RADDB}/sites-available/default.tmp" && \
        mv "${RADDB}/sites-available/default.tmp" "${RADDB}/sites-available/default"
    fi
    echo "[FreeRADIUS] sqlippool lines in default virtual server:"
    grep -nE '^[[:space:]]*sqlippool[[:space:]]*$' "${RADDB}/sites-available/default" || echo "[FreeRADIUS] WARNING: sqlippool not found in default virtual server!"
fi

echo "[FreeRADIUS] Waiting for MariaDB at ${DB_HOST}:${DB_PORT}..."
for i in $(seq 1 30); do
    if mariadb -h "${DB_HOST}" -P "${DB_PORT}" -u "${DB_USER}" ${DB_PASSWORD:+-p"${DB_PASSWORD}"} --skip-ssl -e "SELECT 1" "${DB_NAME}" >/dev/null 2>&1; then
        echo "[FreeRADIUS] MariaDB connection ready."
        break
    fi
    sleep 2
done

# Ensure standard FreeRADIUS SQL tables exist before starting radiusd (prevents crash on fresh DB when read_clients=yes)
mariadb -h "${DB_HOST}" -P "${DB_PORT}" -u "${DB_USER}" ${DB_PASSWORD:+-p"${DB_PASSWORD}"} --skip-ssl "${DB_NAME}" <<'SQL' || true
CREATE TABLE IF NOT EXISTS radcheck (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL DEFAULT '',
    attribute VARCHAR(64) NOT NULL DEFAULT '',
    op CHAR(2) NOT NULL DEFAULT ':=',
    value VARCHAR(253) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_radcheck_username (username(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radreply (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL DEFAULT '',
    attribute VARCHAR(64) NOT NULL DEFAULT '',
    op CHAR(2) NOT NULL DEFAULT '=',
    value VARCHAR(253) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_radreply_username (username(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radgroupcheck (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    groupname VARCHAR(64) NOT NULL DEFAULT '',
    attribute VARCHAR(64) NOT NULL DEFAULT '',
    op CHAR(2) NOT NULL DEFAULT ':=',
    value VARCHAR(253) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_radgroupcheck_groupname (groupname(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radgroupreply (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    groupname VARCHAR(64) NOT NULL DEFAULT '',
    attribute VARCHAR(64) NOT NULL DEFAULT '',
    op CHAR(2) NOT NULL DEFAULT '=',
    value VARCHAR(253) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_radgroupreply_groupname (groupname(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radusergroup (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL DEFAULT '',
    groupname VARCHAR(64) NOT NULL DEFAULT '',
    priority INT(11) NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    KEY idx_radusergroup_username (username(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radacct (
    radacctid BIGINT(21) NOT NULL AUTO_INCREMENT,
    acctsessionid VARCHAR(64) NOT NULL DEFAULT '',
    acctuniqueid VARCHAR(32) NOT NULL DEFAULT '',
    username VARCHAR(64) NOT NULL DEFAULT '',
    realm VARCHAR(64) DEFAULT '',
    nasipaddress VARCHAR(45) NOT NULL DEFAULT '',
    nasportid VARCHAR(32) DEFAULT NULL,
    nasporttype VARCHAR(32) DEFAULT NULL,
    acctstarttime DATETIME NULL DEFAULT NULL,
    acctupdatetime DATETIME NULL DEFAULT NULL,
    acctstoptime DATETIME NULL DEFAULT NULL,
    acctinterval INT(12) DEFAULT NULL,
    acctsessiontime INT(12) UNSIGNED DEFAULT NULL,
    acctauthentic VARCHAR(32) DEFAULT NULL,
    connectinfo_start VARCHAR(50) DEFAULT NULL,
    connectinfo_stop VARCHAR(50) DEFAULT NULL,
    acctinputoctets BIGINT(20) DEFAULT NULL,
    acctoutputoctets BIGINT(20) DEFAULT NULL,
    calledstationid VARCHAR(50) NOT NULL DEFAULT '',
    callingstationid VARCHAR(50) NOT NULL DEFAULT '',
    acctterminatecause VARCHAR(32) NOT NULL DEFAULT '',
    servicetype VARCHAR(32) DEFAULT NULL,
    framedprotocol VARCHAR(32) DEFAULT NULL,
    framedipaddress VARCHAR(45) NOT NULL DEFAULT '',
    framedipv6address VARCHAR(45) NOT NULL DEFAULT '',
    framedipv6prefix VARCHAR(45) NOT NULL DEFAULT '',
    framedinterfaceid VARCHAR(44) NOT NULL DEFAULT '',
    delegatedipv6prefix VARCHAR(45) NOT NULL DEFAULT '',
    PRIMARY KEY (radacctid),
    UNIQUE KEY acctuniqueid (acctuniqueid),
    KEY idx_radacct_username (username),
    KEY idx_radacct_framedipaddress (framedipaddress),
    KEY idx_radacct_acctsessionid (acctsessionid),
    KEY idx_radacct_acctstarttime (acctstarttime),
    KEY idx_radacct_acctstoptime (acctstoptime),
    KEY idx_radacct_nasipaddress (nasipaddress)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radpostauth (
    id INT(11) NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL DEFAULT '',
    pass VARCHAR(64) NOT NULL DEFAULT '',
    reply VARCHAR(32) NOT NULL DEFAULT '',
    authdate TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    KEY idx_radpostauth_username (username(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS nas (
    id INT(10) NOT NULL AUTO_INCREMENT,
    nasname VARCHAR(128) NOT NULL,
    shortname VARCHAR(32) DEFAULT NULL,
    type VARCHAR(30) DEFAULT 'other',
    ports INT(5) DEFAULT 3799,
    secret VARCHAR(60) NOT NULL DEFAULT 'secret',
    server VARCHAR(64) DEFAULT NULL,
    community VARCHAR(50) DEFAULT NULL,
    description VARCHAR(200) DEFAULT 'RADIUS Client',
    PRIMARY KEY (id),
    UNIQUE KEY uq_nas_nasname (nasname)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS radippool (
    id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
    pool_name VARCHAR(30) NOT NULL,
    framedipaddress VARCHAR(15) NOT NULL DEFAULT '',
    nasipaddress VARCHAR(15) NOT NULL DEFAULT '',
    calledstationid VARCHAR(30) NOT NULL DEFAULT '',
    callingstationid VARCHAR(30) NOT NULL DEFAULT '',
    expiry_time DATETIME NULL DEFAULT '1970-01-01 00:00:01',
    username VARCHAR(64) NOT NULL DEFAULT '',
    pool_key VARCHAR(30) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY radippool_poolname_expire (pool_name, expiry_time),
    KEY framedipaddress (framedipaddress),
    KEY radippool_nasip_poolkey_ipaddress (nasipaddress, pool_key, framedipaddress)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
UPDATE radippool SET expiry_time = '1970-01-01 00:00:01' WHERE expiry_time IS NULL;
SQL

# Resolve binary across Alpine (/usr/sbin/radiusd, /opt/sbin/radiusd) and Debian (/usr/sbin/freeradius)
export PATH="/usr/sbin:/sbin:/usr/local/sbin:/opt/sbin:${PATH}"

find_radius_bin() {
    for candidate in \
        "$(command -v radiusd 2>/dev/null || true)" \
        "$(command -v freeradius 2>/dev/null || true)" \
        "/usr/sbin/radiusd" \
        "/opt/sbin/radiusd" \
        "/usr/local/sbin/radiusd" \
        "/usr/sbin/freeradius" \
        "/usr/local/sbin/freeradius"; do
        if [ -n "$candidate" ] && [ -x "$candidate" ]; then
            printf '%s' "$candidate"
            return 0
        fi
    done

    local found
    found="$(find /usr /opt /sbin -maxdepth 4 \( -name radiusd -o -name freeradius \) -type f 2>/dev/null | head -n 1 || true)"
    if [ -n "$found" ] && [ -x "$found" ]; then
        printf '%s' "$found"
        return 0
    fi
    return 1
}

if [ "${1:-}" = "freeradius" ] || [ "${1:-}" = "radiusd" ]; then
    shift
    RADIUS_BIN="$(find_radius_bin || true)"
    if [ -z "$RADIUS_BIN" ]; then
        echo "[FreeRADIUS] ERROR: Could not locate radiusd or freeradius binary in container." >&2
        exit 1
    fi
    echo "[FreeRADIUS] Starting ${RADIUS_BIN} -f -l stdout ..."
    exec "$RADIUS_BIN" -f -l stdout
fi

exec "$@"
