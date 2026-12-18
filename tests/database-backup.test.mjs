import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { sanitizeBackupExtension, streamSqlDumpViaPool } from '../backend/utils/databaseBackup.js';

test('sanitizeBackupExtension normalizes extensions safely', () => {
    assert.equal(sanitizeBackupExtension('.riz'), '.riz');
    assert.equal(sanitizeBackupExtension('riz'), '.riz');
    assert.equal(sanitizeBackupExtension('../sql'), '.sql');
    assert.equal(sanitizeBackupExtension(''), '.sql');
    assert.equal(sanitizeBackupExtension(null), '.sql');
});

test('streamSqlDumpViaPool streams valid SQL dump and skips ignored tables', async () => {
    const mockPool = {
        escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
        query: async (sql, params) => {
            if (sql.startsWith('SHOW FULL TABLES')) {
                return [[
                    { Tables_in_db: 'customers', Table_type: 'BASE TABLE' },
                    { Tables_in_db: 'database_restore_jobs', Table_type: 'BASE TABLE' },
                ]];
            }
            if (sql.startsWith('SHOW CREATE TABLE `customers`')) {
                return [[{ 'Create Table': 'CREATE TABLE `customers` (`id` varchar(50), `name` varchar(100), `balance` int)' }]];
            }
            if (sql.startsWith('SELECT * FROM `customers`')) {
                if (params[1] === 0) {
                    return [[
                        { id: 'CUST-1', name: "Budi O'Neil", balance: 150000 },
                        { id: 'CUST-2', name: null, balance: 0 },
                    ]];
                }
                return [[]];
            }
            throw new Error(`Unexpected query: ${sql}`);
        },
    };

    const res = new PassThrough();
    const chunks = [];
    res.on('data', (c) => chunks.push(String(c)));

    await streamSqlDumpViaPool({
        pool: mockPool,
        res,
        dbName: 'isp_billing',
        ignoredTables: ['database_restore_jobs'],
        batchSize: 100,
    });
    res.end();

    const dump = chunks.join('');
    assert.ok(dump.includes('SET FOREIGN_KEY_CHECKS=0;'));
    assert.ok(dump.includes('DROP TABLE IF EXISTS `customers`;'));
    assert.ok(dump.includes("INSERT INTO `customers` (`id`, `name`, `balance`) VALUES"));
    assert.ok(dump.includes("('CUST-1', 'Budi O\\'Neil', 150000)"));
    assert.ok(dump.includes("('CUST-2', NULL, 0)"));
    assert.equal(dump.includes('database_restore_jobs'), false);
    assert.ok(dump.includes('SET FOREIGN_KEY_CHECKS=1;'));
});
