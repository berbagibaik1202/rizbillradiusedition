import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

const DEFAULT_IGNORED_TABLES = ['database_restore_jobs'];

export const sanitizeBackupExtension = (requestedExt) => {
    const raw = typeof requestedExt === 'string' ? requestedExt.trim() : '';
    const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '');
    if (!cleaned) return '.sql';
    return `.${cleaned}`;
};

export const resolveDumpBinary = () => {
    const isWindows = process.platform === 'win32';
    const names = ['mariadb-dump', 'mysqldump'].map((name) =>
        isWindows && !name.toLowerCase().endsWith('.exe') ? `${name}.exe` : name
    );

    const candidateDirs = isWindows
        ? [
            'C:\\xampp\\mysql\\bin',
            'D:\\xampp\\mysql\\bin',
            'E:\\xampp\\mysql\\bin',
            'C:\\Program Files\\MariaDB 11.4\\bin',
            'C:\\Program Files\\MariaDB 10.6\\bin',
            'C:\\Program Files\\MariaDB 10.5\\bin',
            'C:\\Program Files\\MariaDB 10.4\\bin',
            'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin',
        ]
        : ['/usr/bin', '/usr/local/bin', '/opt/lampp/bin', '/opt/xampp/bin'];

    for (const name of names) {
        for (const dir of candidateDirs) {
            const fullPath = path.join(dir, name);
            if (fs.existsSync(fullPath)) {
                return fullPath;
            }
        }
    }

    const locator = isWindows ? 'where' : 'which';
    for (const name of names) {
        const probe = spawnSync(locator, [name], { encoding: 'utf8' });
        if (probe.status === 0) {
            const firstMatch = String(probe.stdout || '')
                .split(/\r?\n/)
                .map((line) => line.trim())
                .find(Boolean);
            if (firstMatch) return firstMatch;
        }
    }

    return null;
};

const writeChunk = (res, chunk) =>
    new Promise((resolve, reject) => {
        if (res.writableEnded || res.destroyed) {
            resolve();
            return;
        }
        const ok = res.write(chunk);
        if (ok) {
            resolve();
            return;
        }
        const onDrain = () => {
            cleanup();
            resolve();
        };
        const onError = (err) => {
            cleanup();
            reject(err);
        };
        const onClose = () => {
            cleanup();
            resolve();
        };
        const cleanup = () => {
            res.off('drain', onDrain);
            res.off('error', onError);
            res.off('close', onClose);
        };
        res.once('drain', onDrain);
        res.once('error', onError);
        res.once('close', onClose);
    });

const escapeSqlValue = (value, escapeFn) => {
    if (value === null || value === undefined) return 'NULL';
    if (Buffer.isBuffer(value)) {
        return `0x${value.toString('hex')}`;
    }
    if (typeof value === 'boolean') {
        return value ? '1' : '0';
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? String(value) : 'NULL';
    }
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return 'NULL';
        const pad = (n) => String(n).padStart(2, '0');
        const formatted = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
        return `'${formatted}'`;
    }
    if (typeof value === 'object') {
        return escapeFn(JSON.stringify(value));
    }
    return escapeFn(String(value));
};

/**
 * Pure Node.js streaming SQL dumper using the existing mysql2 pool.
 * Guaranteed to work even when mysqldump/mariadb-dump is unavailable or fails.
 */
export const streamSqlDumpViaPool = async ({
    pool,
    res,
    dbName,
    ignoredTables = DEFAULT_IGNORED_TABLES,
    batchSize = 250,
}) => {
    const ignoredSet = new Set(ignoredTables.map((t) => String(t).toLowerCase()));
    const escapeFn = typeof pool.escape === 'function'
        ? (v) => pool.escape(v)
        : (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;

    await writeChunk(
        res,
        `-- Database Backup (${dbName || 'database'})\n` +
        `-- Generated at ${new Date().toISOString()} (Node SQL Streamer)\n` +
        `SET NAMES utf8mb4;\n` +
        `SET FOREIGN_KEY_CHECKS=0;\n` +
        `SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\n\n`
    );

    const [tableRows] = await pool.query('SHOW FULL TABLES WHERE Table_type = ?', ['BASE TABLE']);
    const tableNames = tableRows
        .map((row) => String(Object.values(row)[0] || '').trim())
        .filter((name) => name && !ignoredSet.has(name.toLowerCase()));

    for (const tableName of tableNames) {
        if (res.writableEnded || res.destroyed) break;
        const safeTable = `\`${tableName.replace(/`/g, '``')}\``;

        const [createRows] = await pool.query(`SHOW CREATE TABLE ${safeTable}`);
        const createSql = createRows?.[0]?.['Create Table'] || createRows?.[0]?.['Create View'];
        if (!createSql) continue;

        await writeChunk(
            res,
            `-- Table structure for ${safeTable}\n` +
            `DROP TABLE IF EXISTS ${safeTable};\n` +
            `${createSql};\n\n`
        );

        let offset = 0;
        while (true) {
            if (res.writableEnded || res.destroyed) break;
            const [rows] = await pool.query(`SELECT * FROM ${safeTable} LIMIT ? OFFSET ?`, [batchSize, offset]);
            if (!Array.isArray(rows) || rows.length === 0) break;

            const columns = Object.keys(rows[0]);
            const columnList = columns.map((col) => `\`${col.replace(/`/g, '``')}\``).join(', ');
            const valueTuples = rows.map((row) => {
                const values = columns.map((col) => escapeSqlValue(row[col], escapeFn));
                return `(${values.join(', ')})`;
            });

            await writeChunk(
                res,
                `INSERT INTO ${safeTable} (${columnList}) VALUES\n${valueTuples.join(',\n')};\n`
            );

            if (rows.length < batchSize) break;
            offset += batchSize;
        }

        await writeChunk(res, '\n');
    }

    await writeChunk(res, `SET FOREIGN_KEY_CHECKS=1;\n`);
};

/**
 * Attempts to stream a database dump using mariadb-dump / mysqldump via spawn.
 * Resolves with `{ streamed: true }` if data started streaming to `res`,
 * or `{ streamed: false, error }` if the binary failed before emitting any data
 * (allowing caller to cleanly fall back to `streamSqlDumpViaPool`).
 */
export const tryStreamMysqldump = ({
    res,
    fileName,
    dbHost,
    dbPort,
    dbUser,
    dbPassword,
    dbName,
    ignoredTables = DEFAULT_IGNORED_TABLES,
    onHeadersReady,
}) => {
    const dumpBin = resolveDumpBinary();
    if (!dumpBin) {
        return Promise.resolve({ streamed: false, error: new Error('mysqldump/mariadb-dump binary not found') });
    }

    return new Promise((resolve) => {
        const args = [
            `--host=${dbHost || 'localhost'}`,
            `--port=${dbPort || '3306'}`,
            `--user=${dbUser || 'root'}`,
            '--single-transaction',
            '--quick',
            '--skip-lock-tables',
            '--default-character-set=utf8mb4',
        ];

        // MariaDB 11 client enables SSL verification by default; skip SSL for local/docker internal network
        if (path.basename(dumpBin).toLowerCase().includes('mariadb')) {
            args.push('--skip-ssl');
        }

        for (const table of ignoredTables) {
            args.push(`--ignore-table=${dbName}.${table}`);
        }
        args.push(dbName);

        const childEnv = { ...process.env };
        if (dbPassword) {
            childEnv.MYSQL_PWD = dbPassword;
        }

        let headersSent = false;
        let stderrBuffer = '';
        let settled = false;

        const child = spawn(dumpBin, args, {
            env: childEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });

        const abortChild = () => {
            if (!child.killed) {
                child.kill('SIGTERM');
            }
        };

        res.once('close', () => {
            if (!res.writableEnded) {
                abortChild();
            }
        });

        child.stderr.on('data', (chunk) => {
            stderrBuffer += String(chunk);
        });

        child.stdout.on('data', (chunk) => {
            if (!headersSent) {
                headersSent = true;
                if (typeof onHeadersReady === 'function') {
                    onHeadersReady(fileName);
                }
            }
            if (!res.writableEnded && !res.destroyed) {
                const ok = res.write(chunk);
                if (!ok) {
                    child.stdout.pause();
                    res.once('drain', () => child.stdout.resume());
                }
            }
        });

        child.on('error', (err) => {
            if (settled) return;
            settled = true;
            resolve({ streamed: headersSent, error: err });
        });

        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            if (code === 0 && headersSent) {
                if (!res.writableEnded && !res.destroyed) {
                    res.end();
                }
                resolve({ streamed: true, error: null });
                return;
            }
            const errMsg = stderrBuffer.trim() || `${path.basename(dumpBin)} exited with code ${code}`;
            if (headersSent && !res.writableEnded && !res.destroyed) {
                res.end();
            }
            resolve({ streamed: headersSent, error: new Error(errMsg) });
        });
    });
};
