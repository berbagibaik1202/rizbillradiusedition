import test from 'node:test';
import assert from 'node:assert/strict';
import radiusService from '../backend/radiusService.js';
import vpnService from '../backend/vpnService.js';

test('normalizeRadiusSettings enforces pure Full RADIUS mode and supports local & external DB', () => {
    const def = radiusService.normalizeRadiusSettings({});
    assert.equal(def.mode, 'radius');
    assert.equal(def.connectionType, 'local');
    assert.equal(def.isolirGroupName, 'ISOLIR');
    assert.equal(def.isolirPoolName, 'pool-isolir');
    assert.equal(def.defaultCoaPort, 3799);

    const legacy = radiusService.normalizeRadiusSettings({ mode: 'mikrotik' });
    assert.equal(legacy.mode, 'radius');

    const ext = radiusService.normalizeRadiusSettings({
        mode: 'radius',
        connectionType: 'external',
        externalDb: { host: '103.10.10.5', port: 3307, user: 'raduser', password: 'secret', database: 'freeradius' },
    });
    assert.equal(ext.mode, 'radius');
    assert.equal(ext.connectionType, 'external');
    assert.equal(ext.externalDb.host, '103.10.10.5');
    assert.equal(ext.externalDb.port, 3307);
    assert.equal(radiusService.isRadiusActive({ radius: ext }), true);
});

test('formatUptimeSeconds and parseDurationToSeconds handle RouterOS durations', () => {
    assert.equal(radiusService.formatUptimeSeconds(90061), '1d1h1m1s');
    assert.equal(radiusService.formatUptimeSeconds(45), '45s');
    assert.equal(radiusService.parseDurationToSeconds('1d2h30m'), 86400 + 7200 + 1800);
    assert.equal(radiusService.parseDurationToSeconds('02:30:00'), 9000);
});

test('buildIsolirGroupAttributes includes MikroTik profile, pool, address-list, and rate-limit', () => {
    const res = radiusService.buildIsolirGroupAttributes({
        isolirGroupName: 'ISOLIR',
        isolirProfileName: 'ISOLIR',
        isolirPoolName: 'pool-isolir',
        isolirAddressList: 'ISOLIR',
        isolirRateLimit: '128k/128k',
    });
    assert.equal(res.groupname, 'ISOLIR');
    const map = new Map(res.attributes.map((a) => [a.attribute, a.value]));
    assert.equal(map.get('Mikrotik-Group'), 'ISOLIR');
    assert.equal(map.get('Framed-Pool'), 'pool-isolir');
    assert.equal(map.get('Mikrotik-Address-List'), 'ISOLIR');
    assert.equal(map.get('Mikrotik-Rate-Limit'), '128k/128k');
});

test('buildDisconnectPacket produces valid RFC 5176 Disconnect-Request (Code 40) packet', () => {
    const { packet, identifier } = radiusService.buildDisconnectPacket({
        username: 'budi@isp.net',
        sessionId: '8100001a',
        framedIp: '10.20.30.40',
        secret: 'testing123',
        identifier: 42,
    });
    assert.equal(identifier, 42);
    assert.equal(packet.readUInt8(0), 40); // Disconnect-Request
    assert.equal(packet.readUInt8(1), 42);
    assert.equal(packet.readUInt16BE(2), packet.length);
    assert.ok(packet.length > 20);
    // Request Authenticator (bytes 4..19) must be non-zero MD5 hash
    assert.equal(packet.subarray(4, 20).every((b) => b === 0), false);
});

test('generateMikrotikRadiusScript includes PPPoE, Hotspot, custom Auth/Acct ports, CoA 3799, and Isolir redirect rules', () => {
    const script = radiusService.generateMikrotikRadiusScript({
        radiusServerIp: '103.1.2.3',
        radiusSecret: 'mysecret',
        authPort: 1814,
        acctPort: 1815,
        coaPort: 3799,
        isolirProfileName: 'ISOLIR',
        isolirPoolName: 'pool-isolir',
        isolirAddressList: 'ISOLIR',
        isolirRedirectHost: '103.1.2.3',
    });
    assert.ok(script.includes('service=ppp,hotspot'));
    assert.ok(script.includes('address=103.1.2.3'));
    assert.ok(script.includes('authentication-port=1814 accounting-port=1815'));
    assert.ok(script.includes('/radius incoming set accept=yes port=3799'));
    assert.ok(script.includes('REDIRECT-ISOLIR-HTTP'));
});

test('generateMikrotikRadiusScriptsBundle generates distinct RouterOS v6 and v7 commands', () => {
    const bundle = radiusService.generateMikrotikRadiusScriptsBundle({
        radiusServerIp: '10.100.0.1',
        radiusSecret: 'supersecret',
        nasIp: '10.100.0.2',
        authPort: 1814,
        acctPort: 1815,
        coaPort: 3799,
    });
    assert.ok(bundle.ros6.includes('RouterOS v6'));
    assert.ok(bundle.ros6.includes('timeout=3000ms'));
    assert.ok(bundle.ros6.includes('src-address=10.100.0.2'));
    assert.ok(bundle.ros7.includes('RouterOS v7'));
    assert.ok(bundle.ros7.includes('timeout=3s'));
    assert.ok(bundle.ros7.includes('authentication-port=1814 accounting-port=1815'));
});

test('vpnService generates valid X25519 WireGuard keys and ROS 6/7 VPN scripts', () => {
    const pair = vpnService.generateWireguardKeypair();
    assert.equal(Buffer.from(pair.publicKey, 'base64').length, 32);
    assert.equal(Buffer.from(pair.privateKey, 'base64').length, 32);

    const wgScripts = vpnService.generateVpnMikrotikScripts(
        { name: 'Cabang-1', protocol: 'wireguard', tunnel_ip: '10.100.0.2', wg_private_key: pair.privateKey },
        { serverAddress: '103.1.2.3', wireguardPort: 51820, wireguardPublicKey: 'SERVERPUBKEY', wireguardGatewayIp: '10.100.0.1' }
    );
    assert.ok(wgScripts.ros7.includes('/interface wireguard add'));
    assert.ok(wgScripts.ros7.includes('endpoint-address=103.1.2.3'));
    assert.ok(wgScripts.ros6.includes('l2tp-client'));

    const serverConf = vpnService.generateWireguardServerConfig(
        [{ name: 'Cabang-1', protocol: 'wireguard', status: 'active', tunnel_ip: '10.100.0.2', wg_public_key: pair.publicKey }],
        { wireguardGatewayIp: '10.100.0.1', wireguardPort: 51820 }
    );
    assert.ok(serverConf.includes('[Interface]'));
    assert.ok(serverConf.includes(`PublicKey = ${pair.publicKey}`));
    assert.ok(serverConf.includes('AllowedIPs = 10.100.0.2/32'));
});

test('parseMikrotikPppoeImport parses MikroTik .rsc export, CSV, and JSON backups', () => {
    const rsc = `
# RouterOS export
/ppp secret
add comment="310890001" name=budi password=12345 profile=10Mbps service=pppoe
add disabled=yes name="ani@isp" \\
    password="pass word" profile="20Mbps" remote-address=10.20.0.5
/ip address
add address=192.168.88.1/24 interface=bridge
`;
    const rscUsers = radiusService.parseMikrotikPppoeImport(rsc);
    assert.equal(rscUsers.length, 2);
    assert.equal(rscUsers[0].name, 'budi');
    assert.equal(rscUsers[0].password, '12345');
    assert.equal(rscUsers[0].profile, '10Mbps');
    assert.equal(rscUsers[0].comment, '310890001');
    assert.equal(rscUsers[0].disabled, false);
    assert.equal(rscUsers[1].name, 'ani@isp');
    assert.equal(rscUsers[1].password, 'pass word');
    assert.equal(rscUsers[1].remoteAddress, '10.20.0.5');
    assert.equal(rscUsers[1].disabled, true);

    const csv = `username;password;profile;comment;remote_address;disabled\ncitra;secret1;15Mbps;C003;10.20.0.9;no\ndoni;secret2;30Mbps;C004;;yes`;
    const csvUsers = radiusService.parseMikrotikPppoeImport(csv);
    assert.equal(csvUsers.length, 2);
    assert.equal(csvUsers[0].name, 'citra');
    assert.equal(csvUsers[0].remoteAddress, '10.20.0.9');
    assert.equal(csvUsers[1].disabled, true);

    const jsonUsers = radiusService.parseMikrotikPppoeImport(
        JSON.stringify([{ username: 'eko', password: 'abc', profile: '50Mbps' }])
    );
    assert.equal(jsonUsers.length, 1);
    assert.equal(jsonUsers[0].name, 'eko');
    assert.equal(jsonUsers[0].profile, '50Mbps');
});

test('exportPppoeUsersToMikrotikRsc and exportPppoeUsersToCsv round-trip cleanly with parser', () => {
    const sample = [
        { name: 'budi', password: '12345', profile: '10Mbps', service: 'pppoe', comment: 'CUS-001', remoteAddress: '10.20.0.5', disabled: false },
        { name: 'ani@isp', password: 'pass "quoted"', profile: '20Mbps', service: 'pppoe', comment: 'CUS-002', remoteAddress: '', disabled: true },
    ];
    const rsc = radiusService.exportPppoeUsersToMikrotikRsc(sample);
    assert.ok(rsc.includes('/ppp secret'));
    assert.ok(rsc.includes('remote-address=10.20.0.5'));
    assert.ok(rsc.includes('disabled=yes'));

    const roundTrip = radiusService.parseMikrotikPppoeImport(rsc, 'rsc');
    assert.equal(roundTrip.length, 2);
    assert.equal(roundTrip[0].name, 'budi');
    assert.equal(roundTrip[0].remoteAddress, '10.20.0.5');
    assert.equal(roundTrip[1].password, 'pass "quoted"');
    assert.equal(roundTrip[1].disabled, true);

    const csv = radiusService.exportPppoeUsersToCsv(sample);
    const csvRoundTrip = radiusService.parseMikrotikPppoeImport(csv, 'csv');
    assert.equal(csvRoundTrip.length, 2);
    assert.equal(csvRoundTrip[1].name, 'ani@isp');
    assert.equal(csvRoundTrip[1].disabled, true);
});

test('expandIpv4Range generates valid IPv4 ranges and rejects invalid or oversized inputs', () => {
    const ips = radiusService.expandIpv4Range('10.50.0.2', '10.50.0.5');
    assert.deepEqual(ips, ['10.50.0.2', '10.50.0.3', '10.50.0.4', '10.50.0.5']);

    assert.throws(() => radiusService.expandIpv4Range('10.50.0.10', '10.50.0.2'));
    assert.throws(() => radiusService.expandIpv4Range('999.1.1.1', '10.50.0.2'));
    assert.throws(() => radiusService.expandIpv4Range('10.0.0.1', '10.0.20.254', 100));
});

test('generateMikrotikRadiusScriptsBundle supports full URL isolir redirect via Web Proxy', () => {
    const bundle = radiusService.generateMikrotikRadiusScriptsBundle({
        radiusServerIp: '10.100.0.1',
        radiusSecret: 'sec123',
        isolirRedirectHost: 'https://rizki-tech.com/isolir/',
    });
    assert.ok(bundle.ros7.includes('/ip proxy set enabled=yes port=8080'));
    assert.ok(bundle.ros7.includes('dst-host=rizki-tech.com action=allow'));
    assert.ok(bundle.ros7.includes('action=redirect action-data="rizki-tech.com/isolir/"'));
    assert.ok(bundle.ros7.includes('dst-address=[:resolve "rizki-tech.com"]'));
    assert.ok(!bundle.ros7.includes('[:resolve "https://'));
    assert.ok(bundle.ros6.includes('action=deny redirect-to="rizki-tech.com/isolir/"'));
});

test('generateMikrotikSoftReminderScriptsBundle generates non-blocking cooldown redirect rules for ROS v6 & v7', () => {
    const bundle = radiusService.generateMikrotikSoftReminderScriptsBundle({
        reminderUrl: 'https://radbill.rizki-tech.com/#unpaid-reminder',
        addressList: 'UNPAID',
        intervalHours: 6,
    });
    assert.ok(bundle.ros7.includes('action=redirect action-data="radbill.rizki-tech.com/#unpaid-reminder"'));
    assert.ok(!bundle.ros7.includes('https://'));
    assert.ok(bundle.ros7.includes('src-address-list=UNPAID_SEEN action=accept'));
    assert.ok(bundle.ros7.includes('src-address-list=UNPAID action=redirect to-ports=8080'));
    assert.ok(bundle.ros7.includes('chain=input protocol=tcp dst-port=8080 src-address-list=UNPAID action=add-src-to-address-list address-list=UNPAID_SEEN address-list-timeout=6h'));
    assert.ok(!bundle.ros7.includes('action=drop'));
    assert.ok(bundle.ros6.includes('action=deny redirect-to="radbill.rizki-tech.com/#unpaid-reminder"'));
});

test('parseMikrotikPppoeImport preserves profile across RouterOS mid-word backslash line wraps', () => {
    const rsc = [
        '/ppp secret',
        'add comment="Pelanggan Panjang" name=user1 password=pass1 pro\\',
        '    file=GOLD service=pppoe',
        'add name=user2 password=pass2 \\',
        '    profile=SILVER service=pppoe',
    ].join('\n');
    const parsed = radiusService.parseMikrotikPppoeImport(rsc, 'rsc');
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].name, 'user1');
    assert.equal(parsed[0].profile, 'GOLD');
    assert.equal(parsed[1].name, 'user2');
    assert.equal(parsed[1].profile, 'SILVER');
});
