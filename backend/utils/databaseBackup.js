import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

const DEFAULT_IGNORED_TABLES = ['database_restore_jobs'];
const BACKUP_JOB_TTL_MS = 10 * 60 * 1000; // 10 minutes

const backupJobs = new Map();
const downloadTokens = new Map();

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

const writeChunk = (stream, chunk) =>
    new Promise((resolve, reject) => {
        if (stream.writableEnded || stream.destroyed) {
            resolve();
            return;
        }
        const ok = stream.write(chunk);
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
            stream.off('drain', onDrain);
            stream.off('error', onError);
            stream.off('close', onClose);
        };
        stream.once('drain', onDrain);
        stream.once('error', onError);
        stream.once('close', onClose);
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
    onProgress,
}) => {
    const ignoredSet = new Set(ignoredTables.map((t) => String(t).toLowerCase()));
    const escapeFn = typeof pool.escape === 'function'
        ? (v) => pool.escape(v)
        : (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;

    let bytesWritten = 0;
    const emitChunk = async (text) => {
        const buf = Buffer.from(text, 'utf8');
        await writeChunk(res, buf);
        bytesWritten += buf.length;
        if (typeof onProgress === 'function') {
            onProgress(bytesWritten);
        }
    };

    await emitChunk(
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

        await emitChunk(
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

            await emitChunk(
                `INSERT INTO ${safeTable} (${columnList}) VALUES\n${valueTuples.join(',\n')};\n`
            );

            if (rows.length < batchSize) break;
            offset += batchSize;
        }

        await emitChunk('\n');
    }

    await emitChunk(`SET FOREIGN_KEY_CHECKS=1;\n`);
    return bytesWritten;
};

/**
 * Attempts to stream a database dump using mariadb-dump / mysqldump via spawn.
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
    onProgress,
}) => {
    const dumpBin = resolveDumpBinary();
    if (!dumpBin) {
        return Promise.resolve({ streamed: false, bytesWritten: 0, error: new Error('mysqldump/mariadb-dump binary not found') });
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
        let bytesWritten = 0;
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
            bytesWritten += chunk.length;
            if (typeof onProgress === 'function') {
                onProgress(bytesWritten);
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
            resolve({ streamed: headersSent, bytesWritten, error: err });
        });

        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            if (code === 0 && headersSent) {
                if (!res.writableEnded && !res.destroyed) {
                    res.end();
                }
                resolve({ streamed: true, bytesWritten, error: null });
                return;
            }
            const errMsg = stderrBuffer.trim() || `${path.basename(dumpBin)} exited with code ${code}`;
            if (headersSent && !res.writableEnded && !res.destroyed) {
                res.end();
            }
            resolve({ streamed: headersSent, bytesWritten, error: new Error(errMsg) });
        });
    });
};

const cleanupExpiredBackupJobs = () => {
    const now = Date.now();
    for (const [jobId, job] of backupJobs.entries()) {
        if (job.expiresAt && job.expiresAt <= now) {
            if (job.filePath) {
                fs.unlink(job.filePath, () => {});
            }
            if (job.downloadToken) {
                downloadTokens.delete(job.downloadToken);
            }
            backupJobs.delete(jobId);
        }
    }
};

const finishWriteStream = (stream) =>
    new Promise((resolve, reject) => {
        if (stream.writableFinished) {
            resolve();
            return;
        }
        stream.once('finish', resolve);
        stream.once('error', reject);
        if (!stream.writableEnded) {
            stream.end();
        }
    });

/**
 * Starts a background database backup job that writes to a temp file and
 * issues a short-lived one-time download token so the browser can perform
 * a native download without fetch().blob() or proxy timeout issues.
 */
export const startDatabaseBackupJob = ({
    pool,
    dbHost,
    dbPort,
    dbUser,
    dbPassword,
    dbName,
    extension = '.riz',
    ignoredTables = DEFAULT_IGNORED_TABLES,
}) => {
    cleanupExpiredBackupJobs();

    const jobId = crypto.randomUUID();
    const safeExt = sanitizeBackupExtension(extension);
    const date = new Date().toISOString().slice(0, 10);
    const safeDbName = String(dbName || 'database').replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `backup-${safeDbName}-${date}${safeExt}`;
    const tempFilePath = path.join(os.tmpdir(), `rizbill-${jobId}-${fileName}`);

    const job = {
        id: jobId,
        status: 'running',
        fileName,
        filePath: tempFilePath,
        bytesWritten: 0,
        sizeBytes: 0,
        engine: null,
        downloadToken: null,
        message: 'Membuat file backup database...',
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        expiresAt: Date.now() + BACKUP_JOB_TTL_MS,
    };

    backupJobs.set(jobId, job);

    setImmediate(async () => {
        let fileStream = null;
        try {
            fileStream = fs.createWriteStream(tempFilePath);
            const dumpResult = await tryStreamMysqldump({
                res: fileStream,
                fileName,
                dbHost: dbHost || 'localhost',
                dbPort: dbPort || '3306',
                dbUser,
                dbPassword,
                dbName,
                ignoredTables,
                onProgress: (bytes) => {
                    job.bytesWritten = bytes;
                    job.engine = 'mysqldump';
                },
            });

            if (dumpResult.streamed && !dumpResult.error) {
                await finishWriteStream(fileStream);
            } else {
                // Close & remove partial/empty file before fallback
                try {
                    fileStream.destroy();
                } catch {}
                await fs.promises.unlink(tempFilePath).catch(() => {});

                console.warn('[Database Backup Job] mysqldump failed; falling back to Node SQL streamer:', dumpResult.error?.message);
                job.bytesWritten = 0;
                job.engine = 'node-sql';
                job.message = 'Membuat backup dengan mode SQL streamer...';

                fileStream = fs.createWriteStream(tempFilePath);
                await streamSqlDumpViaPool({
                    pool,
                    res: fileStream,
                    dbName,
                    ignoredTables,
                    onProgress: (bytes) => {
                        job.bytesWritten = bytes;
                    },
                });
                await finishWriteStream(fileStream);
            }

            const stat = await fs.promises.stat(tempFilePath);
            if (!stat || stat.size <= 0) {
                throw new Error('File backup yang dihasilkan kosong.');
            }

            const token = crypto.randomBytes(32).toString('hex');
            job.status = 'completed';
            job.sizeBytes = stat.size;
            job.bytesWritten = stat.size;
            job.downloadToken = token;
            job.message = 'Backup database siap diunduh.';
            job.finishedAt = new Date().toISOString();
            job.expiresAt = Date.now() + BACKUP_JOB_TTL_MS;

            downloadTokens.set(token, {
                jobId,
                filePath: tempFilePath,
                fileName,
                expiresAt: job.expiresAt,
            });
        } catch (error) {
            console.error('[Database Backup Job] Failed:', error);
            try {
                fileStream?.destroy();
            } catch {}
            await fs.promises.unlink(tempFilePath).catch(() => {});
            job.status = 'failed';
            job.error = error?.message || 'Gagal membuat backup database.';
            job.message = job.error;
            job.finishedAt = new Date().toISOString();
            job.expiresAt = Date.now() + BACKUP_JOB_TTL_MS;
        }
    });

    return formatBackupJob(job);
};

export const formatBackupJob = (job) => {
    if (!job) return null;
    return {
        id: job.id,
        status: job.status,
        fileName: job.fileName,
        bytesWritten: job.bytesWritten,
        sizeBytes: job.sizeBytes,
        engine: job.engine,
        downloadUrl: job.downloadToken ? `/api/public/database-backup/${job.downloadToken}` : null,
        message: job.message,
        error: job.error,
        createdAt: job.createdAt,
        finishedAt: job.finishedAt,
    };
};

export const getDatabaseBackupJob = (jobId) => {
    cleanupExpiredBackupJobs();
    const job = backupJobs.get(jobId);
    return formatBackupJob(job);
};

export const resolveBackupDownloadToken = (token) => {
    cleanupExpiredBackupJobs();
    const entry = downloadTokens.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
        downloadTokens.delete(token);
        return null;
    }
    if (!fs.existsSync(entry.filePath)) {
        downloadTokens.delete(token);
        return null;
    }
    return entry;
};
