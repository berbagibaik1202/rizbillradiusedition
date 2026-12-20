import test from 'node:test';
import assert from 'node:assert/strict';
import { ACS_SYNC_MINIMAL_PROJECTION, buildMinimalAcsDeviceCacheRow } from '../backend/routes/acsRoutes.js';

test('ACS_SYNC_MINIMAL_PROJECTION contains no MongoDB-incompatible wildcards and includes WAN/Optical/VirtualParameters', () => {
    assert.equal(ACS_SYNC_MINIMAL_PROJECTION.includes('*'), false);
    assert.ok(ACS_SYNC_MINIMAL_PROJECTION.includes('InternetGatewayDevice.WANDevice'));
    assert.ok(ACS_SYNC_MINIMAL_PROJECTION.includes('Device.PPP'));
    assert.ok(ACS_SYNC_MINIMAL_PROJECTION.includes('Device.Optical'));
    assert.ok(ACS_SYNC_MINIMAL_PROJECTION.includes('Device.PON'));
    assert.ok(ACS_SYNC_MINIMAL_PROJECTION.includes('VirtualParameters'));
});

test('buildMinimalAcsDeviceCacheRow extracts PPPoE username and RX power from TR-098 ZTE/Huawei payload', () => {
    const device = {
        _id: 'ZTEGC1234567',
        _lastInform: new Date().toISOString(),
        InternetGatewayDevice: {
            DeviceInfo: {
                ModelName: { _value: 'F609' },
            },
            WANDevice: {
                1: {
                    X_ZTE_dummy: {},
                    'X_ZTE-COM_WANPONInterfaceConfig': {
                        RXPower: { _value: '-21.45' },
                    },
                    WANConnectionDevice: {
                        1: {
                            WANPPPConnection: {
                                1: {
                                    Username: { _value: 'budi@isp.net' },
                                },
                            },
                        },
                    },
                },
            },
        },
    };

    const row = buildMinimalAcsDeviceCacheRow(device);
    assert.equal(row.serialNumber, 'ZTEGC1234567');
    assert.equal(row.productClass, 'F609');
    assert.equal(row.pppoeUsername, 'budi@isp.net');
    assert.equal(row.rxPower, '-21.45 dBm');
    assert.equal(row.isOnline, 1);
});

test('buildMinimalAcsDeviceCacheRow extracts PPPoE username and RX power from VirtualParameters (pppUsername & redaman)', () => {
    const device = {
        _id: 'HWTC88990011',
        _lastInform: new Date().toISOString(),
        _deviceId: {
            _ProductClass: 'HG8245H5',
        },
        VirtualParameters: {
            pppUsername: { _value: 'siti_fiber01' },
            redaman: { _value: '-19.8' },
        },
    };

    const row = buildMinimalAcsDeviceCacheRow(device);
    assert.equal(row.serialNumber, 'HWTC88990011');
    assert.equal(row.productClass, 'HG8245H5');
    assert.equal(row.pppoeUsername, 'siti_fiber01');
    assert.equal(row.rxPower, '-19.80 dBm');
});
