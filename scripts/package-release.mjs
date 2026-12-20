import fs from 'fs/promises';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');
const distBackendManifestPath = path.join(distDir, 'backend', 'build-manifest.json');
const sourceBackendManifestPath = path.join(rootDir, 'backend', 'build-manifest.json');
const releaseBackendManifestPath = path.join(releaseDir, 'build-manifest.json');
const releaseManifestPath = path.join(releaseDir, 'release-manifest.json');
const sourceReleaseManifestPath = path.join(rootDir, 'release-manifest.json');

const rootFilesToCopy = [
    'package.json',
    'package-lock.json',
    'server.js',
    'pwa-192.png',
    'pwa-512.png',
    'install-vps.sh',
    'docker-entrypoint.js',
    'docker-compose.vps.yml',
    'Dockerfile.updater',
    'docker.env.example',
    'scripts/docker-healthwatch.sh',
];

function resolveGitInfo() {
    const headResult = spawnSync('git', ['rev-parse', '--short=12', 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
    });

    const branchResult = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
    });

    const commit = headResult.status === 0 ? String(headResult.stdout || '').trim() : '';
    const branch = branchResult.status === 0 ? String(branchResult.stdout || '').trim() : '';

    return {
        gitCommit: commit || null,
        gitBranch: branch || null,
    };
}

async function ensureDir(dirPath) {
    await fs.mkdir(dirPath, { recursive: true });
}

async function cleanDir(dirPath) {
    await fs.rm(dirPath, { recursive: true, force: true });
    await ensureDir(dirPath);
}

async function copyFile(sourcePath, targetPath) {
    await ensureDir(path.dirname(targetPath));
    await fs.copyFile(sourcePath, targetPath);
}

async function walkDirectory(dirPath) {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const results = [];

    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            results.push(...await walkDirectory(fullPath));
            continue;
        }
        results.push(fullPath);
    }

    return results;
}

async function copyDirectory(sourceDir, targetDir) {
    const files = await walkDirectory(sourceDir);
    for (const sourcePath of files) {
        const relativePath = path.relative(sourceDir, sourcePath);
        const targetPath = path.join(targetDir, relativePath);
        await copyFile(sourcePath, targetPath);
    }
}

async function readJsonIfExists(filePath) {
    try {
        const raw = await fs.readFile(filePath, 'utf8');
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function collectCurrentAssetReferences(sourceDir) {
    const referenced = new Set();
    const inspectFiles = [
        path.join(sourceDir, 'index.html'),
        path.join(sourceDir, 'manifest.webmanifest'),
        path.join(sourceDir, 'sw.js'),
    ];

    for (const filePath of inspectFiles) {
        try {
            const content = await fs.readFile(filePath, 'utf8');
            for (const match of content.matchAll(/\/assets\/[^"'`\s)<>]+/g)) {
                referenced.add(match[0].replace(/^\//, ''));
            }
            for (const match of content.matchAll(/workbox-[^"'`\s)]+\.js/g)) {
                referenced.add(match[0]);
            }
            for (const match of content.matchAll(/(?:registerSW\.js|manifest\.webmanifest|sw\.js)/g)) {
                referenced.add(match[0]);
            }
        } catch {
            // ignore missing optional files
        }
    }

    return referenced;
}

async function writeJson(filePath, data) {
    await ensureDir(path.dirname(filePath));
    await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function writeReleaseDockerfile(targetPath) {
    const dockerfile = [
        'FROM node:20-bookworm-slim',
        '',
        'WORKDIR /app',
        'ENV NODE_ENV=production',
        '',
        'RUN apt-get update \\',
        '    && apt-get install -y --no-install-recommends mariadb-client \\',
        '    && rm -rf /var/lib/apt/lists/*',
        '',
        'COPY package*.json ./',
        'RUN npm ci --omit=dev && npm cache clean --force',
        '',
        'COPY . /app/dist',
        'COPY docker-entrypoint.js ./docker-entrypoint.js',
        '',
        'EXPOSE 3002',
        '',
        'CMD ["node", "docker-entrypoint.js"]',
        '',
    ].join('\n');

    await fs.writeFile(targetPath, dockerfile, 'utf8');
}

async function writeReleaseDockerignore(targetPath) {
    const dockerignore = [
        '.git',
        'node_modules',
        'dist',
        'release',
        'docker.env',
        'docker.env.example',
        'Dockerfile',
        'docker-compose.vps.yml',
        'release-manifest.json',
        'scripts/',
        '*.log',
        '.env',
        '.env.local',
        'backend/.env',
        '',
    ].join('\n');

    await fs.writeFile(targetPath, dockerignore, 'utf8');
}

async function writeReleaseReadme(targetPath) {
    const readme = [
        '# RizBill RADIUS Edition — Release Package',
        '',
        'Paket hasil build produksi **RizkiTechBill RADIUS Multi-NAS Edition** (PPPoE, Hotspot, Isolir Profile + Halaman Isolir, CoA 3799, serta FreeRADIUS Docker siap pakai).',
        '',
        '## Install Cepat di VPS',
        '',
        '```bash',
        'git clone -b release-push --single-branch https://github.com/berbagibaik1202/rizbillradiusedition.git rizbillradius',
        'cd rizbillradius',
        'bash install-vps.sh',
        '```',
        '',
        'Installer akan otomatis membuat `docker.env`, database MariaDB, container `app`, container `freeradius` (UDP `1812` & `1813`), `app-watchdog`, dan `app-updater`.',
        '',
        'Pastikan firewall VPS membuka **UDP 1812** (Auth) dan **UDP 1813** (Acct), serta di router MikroTik aktifkan `/radius incoming` port **UDP 3799** untuk CoA Disconnect.',
        'Setelah berjalan, buka **Portal Admin -> Settings -> RADIUS & Multi-NAS** untuk inisialisasi skema FreeRADIUS, tambah NAS router, dan generate script MikroTik.',
        '',
        'Kalau pakai Nginx Proxy Manager, arahkan upstream ke `APP_INSTANCE_NAME:3002`.',
        '',
        '## Update Deployment Manual (Aman, Tanpa Hapus Database)',
        '',
        '```bash',
        'git fetch origin',
        'git reset --hard origin/release-push',
        'git clean -fd -e docker.env -e backend/uploads -e backend/whatsapp_session',
        'docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build',
        '```',
        '',
        'Untuk update dari UI (**Settings -> Update App**), pastikan di `docker.env`:',
        '- `APP_UPDATE_REPO_URL=https://github.com/berbagibaik1202/rizbillradiusedition.git`',
        '- `APP_UPDATE_GIT_BRANCH=release-push`',
        '',
        '## Reset Total dan Build Ulang (Menghapus Database!)',
        '',
        '```bash',
        'docker compose --env-file docker.env -f docker-compose.vps.yml down -v --remove-orphans',
        'docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build',
        '```',
        '',
    ].join('\n');

    await fs.writeFile(targetPath, readme, 'utf8');
}

async function main() {
    await fs.access(distDir);
    await cleanDir(releaseDir);

    await copyDirectory(distDir, releaseDir);
    await copyDirectory(path.join(rootDir, 'updater'), path.join(releaseDir, 'updater'));
    await copyDirectory(path.join(rootDir, 'freeradius'), path.join(releaseDir, 'freeradius'));

    for (const relativePath of rootFilesToCopy) {
        const sourcePath = path.join(rootDir, relativePath);
        const targetPath = path.join(releaseDir, relativePath);
        await copyFile(sourcePath, targetPath);
    }

    const backendManifest =
        await readJsonIfExists(distBackendManifestPath) ||
        await readJsonIfExists(sourceBackendManifestPath);

    await writeReleaseDockerfile(path.join(releaseDir, 'Dockerfile'));
    await writeReleaseDockerignore(path.join(releaseDir, '.dockerignore'));
    await writeReleaseReadme(path.join(releaseDir, 'README.md'));

    if (backendManifest) {
        await writeJson(releaseBackendManifestPath, backendManifest);
    }

    const builtAt = new Date().toISOString();
    const gitInfo = resolveGitInfo();
    const manifest = {
        appVersion: gitInfo.gitCommit ? `build-${gitInfo.gitCommit}` : `build-${builtAt.replace(/[:.]/g, '-')}`,
        gitCommit: gitInfo.gitCommit,
        gitBranch: gitInfo.gitBranch,
        builtAt,
        sourceDir: distDir,
        releaseDir,
        copiedRootFiles: rootFilesToCopy,
        dockerfile: 'Dockerfile',
        note: 'Release folder contains flattened dist output plus deployment files outside dist.',
    };

    await writeJson(releaseManifestPath, manifest);
    await writeJson(sourceReleaseManifestPath, manifest);

    console.log(`[package:release] Created release package at ${releaseDir}`);
}

main().catch((error) => {
    console.error('[package:release] Failed:', error);
    process.exit(1);
});
