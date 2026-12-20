import test from 'node:test';
import assert from 'node:assert/strict';
import radiusService from '../backend/radiusService.js';

test('normalizeRadiusSettings applies safe defaults and supports local & external modes', () => {
    const def = radiusService.normalizeRadiusSettings({});
    assert.equal(def.mode, 'mikrotik');
    assert.equal(def.connectionType, 'local');
    assert.equal(def.isolirGroupName, 'ISOLIR');
    assert.equal(def.isolirPoolName, 'pool-isolir');
    assert.equal(def.defaultCoaPort, 3799);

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
    assert.equal(radiusService.isMikrotikApiActive({ radius: ext }), false);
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

test('generateMikrotikRadiusScript includes PPPoE, Hotspot, CoA 3799, and Isolir redirect rules', () => {
    const script = radiusService.generateMikrotikRadiusScript({
        radiusServerIp: '103.1.2.3',
        radiusSecret: 'mysecret',
        coaPort: 3799,
        isolirProfileName: 'ISOLIR',
        isolirPoolName: 'pool-isolir',
        isolirAddressList: 'ISOLIR',
        isolirRedirectHost: '103.1.2.3',
    });
    assert.ok(script.includes('service=ppp,hotspot'));
    assert.ok(script.includes('address=103.1.2.3'));
    assert.ok(script.includes('/radius incoming set accept=yes port=3799'));
    assert.ok(script.includes('REDIRECT-ISOLIR-HTTP'));
});
