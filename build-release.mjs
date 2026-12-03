// 生成单一安装 zip：运行闭包 + styles 样式源码。零依赖。
// 用法：node build-release.mjs [输出目录]   默认输出到 ./dist
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] || path.join(root, 'dist'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const version = String(manifest.version || 'dev').replace(/[^\w.-]/g, '_');
const relOf = (full) => path.relative(root, full).replace(/\\/g, '/');

const INSTALL_ROOT_FILES = [
    'manifest.json',
    'index.js',
    'style.css',
    'LICENSE',
    'README.md',
    'ARCHITECTURE.md',
    'CHANGELOG.md',
];
const REQUIRED_TREE_DIRS = ['src', 'templates', 'vendor', 'images', 'docs/architecture'];
const DENY_NAME = /^(?:AGENTS\.md|MODULES\.md|DESIGN\.md|DEVELOPMENT\.md|todo\.md|pre-commit-size\.mjs|build-.*\.mjs)$/i;
const DENY_FILE = /\.(?:map|bak|orig|tmp|log|zip)$/i;
const DENY_DIR = new Set(['.git', '.workbuddy-ai', 'node_modules', 'temp', 'tmp', '_tmp', '_archive', 'shots', 'screenshots', 'dev', 'test', 'dist']);

function assertRootStyleIsBuilt() {
    const full = path.join(root, 'style.css');
    if (!fs.existsSync(full)) throw new Error('根目录 style.css 缺失');
    const text = fs.readFileSync(full, 'utf8');
    if (!text.trim()) throw new Error('根目录 style.css 为空');
    const imports = [...text.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?/gi)]
        .map((m) => m[1])
        .filter((spec) => !/^(?:https?:|data:|\/\/)/i.test(spec));
    if (imports.length) {
        throw new Error(
            '根目录 style.css 是 @import 外壳，不符合拆分样式标准。\n' +
            '样式唯一真源是 styles/ 分文件；请先改 styles/，再构建出完整 style.css 后打包。'
        );
    }
}

assertRootStyleIsBuilt();

function walk(current, files) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (DENY_DIR.has(entry.name)) continue;
            walk(path.join(current, entry.name), files);
            continue;
        }
        if (DENY_NAME.test(entry.name) || DENY_FILE.test(entry.name)) continue;
        const full = path.join(current, entry.name);
        const rel = relOf(full);
        if (rel.startsWith('/') || rel.includes('\\') || rel.split('/').includes('..')) {
            throw new Error(`拒绝打包异常路径：${rel}`);
        }
        files.push({ full, rel });
    }
}

function collectInstall() {
    const files = [];
    for (const name of INSTALL_ROOT_FILES) {
        const full = path.join(root, name);
        if (!fs.existsSync(full)) throw new Error(`随包文件缺失：${name}`);
        if (fs.statSync(full).size === 0) throw new Error(`随包文件为空：${name}`);
        files.push({ full, rel: name });
    }
    const treeDirs = [...REQUIRED_TREE_DIRS, 'styles'];
    for (const dir of treeDirs) {
        const base = path.join(root, dir);
        if (!fs.existsSync(base)) throw new Error(`随包目录缺失：${dir}`);
        walk(base, files);
    }
    return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

// 随包文档边界：安装 zip 内只写结论，不写插件目录外的脚本/工具路径与本机路径。
const EXTERNAL_TOOL_PATTERN = /(?:code-audit|sillytavern-extension-dev|build-css\.mjs|build-check\.mjs|project-audit\.mjs|pre-commit-size\.mjs|[A-Za-z]:\\|共享脚本库)/i;
function assertPackageDocsClean(files) {
    const offenders = [];
    for (const { full, rel } of files) {
        if (!rel.endsWith('.md')) continue;
        fs.readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, i) => {
            if (EXTERNAL_TOOL_PATTERN.test(line)) offenders.push(`  ${rel}:${i + 1}  ${line.trim()}`);
        });
    }
    if (offenders.length) {
        throw new Error(
            '随包文档出现插件目录外的脚本/工具路径，已拦截打包。\n' +
            '这些细节只写进源码仓库的 DEVELOPMENT.md，随包文档只写结论。\n' +
            offenders.join('\n')
        );
    }
}

function resolveRelativeSpecifier(ownerRel, spec) {
    const clean = spec.split(/[?#]/)[0];
    const abs = path.resolve(root, path.dirname(ownerRel), clean);
    const rel = relOf(abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel;
}

function assertRuntimeClosure(files) {
    const packaged = new Set(files.map((f) => f.rel));
    const offenders = [];

    for (const key of ['js', 'css']) {
        const rel = String(manifest[key] || '').replace(/^\.\//, '');
        if (!rel) offenders.push(`manifest.json 未声明 ${key}`);
        else if (!packaged.has(rel)) offenders.push(`manifest.json 指向的 ${key} 不在安装包：${rel}`);
    }

    for (const dir of REQUIRED_TREE_DIRS) {
        if (!files.some((f) => f.rel.startsWith(`${dir}/`))) {
            offenders.push(`安装包缺少运行目录：${dir}/`);
        }
    }

    // styles/ 是唯一样式真源，固定随包；根 style.css 已由 assertRootStyleIsBuilt() 确认为构建产物。
    if (!files.some((f) => f.rel.startsWith('styles/'))) {
        offenders.push('安装包缺少样式源码目录：styles/');
    }

    for (const { rel } of files) {
        if (/^(?:temp|tmp|shots|screenshots|_archive|dist|dev|test)\//i.test(rel)) {
            offenders.push(`安装包不应包含临时目录：${rel}`);
        }
    }

    // 相对 import / export-from / 动态 import / new URL(..., import.meta.url) 必须能在包内解析。
    const RELATIVE_RE = /(?:from\s+|import\s*\(\s*|new\s+URL\(\s*|^\s*import\s+)(['"`])(\.\.?\/[^'"`]+)\1/gm;
    for (const { full, rel } of files) {
        if (!/\.(?:js|mjs)$/i.test(rel)) continue;
        const text = fs.readFileSync(full, 'utf8');
        for (const match of text.matchAll(RELATIVE_RE)) {
            const spec = match[2];
            if (spec.includes('${')) continue;
            const target = resolveRelativeSpecifier(rel, spec);
            if (!target) continue;
            const candidates = [target, `${target}.js`, `${target}.mjs`, `${target}/index.js`, `${target}/index.mjs`];
            if (!candidates.some((candidate) => packaged.has(candidate))) {
                offenders.push(`${rel} 引用了安装包内不存在的文件：${spec} → ${target}`);
            }
        }
    }

    // shell.js 的 templateIds 必须逐个落到 templates/<id>.html。
    const shellPath = path.join(root, 'src', 'ui', 'shell.js');
    if (!fs.existsSync(shellPath)) {
        offenders.push('src/ui/shell.js 缺失，无法校验模板闭包');
    } else {
        const shell = fs.readFileSync(shellPath, 'utf8');
        const block = shell.match(/const\s+templateIds\s*=\s*\[([\s\S]*?)\]/);
        const ids = block ? [...block[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]) : [];
        if (ids.length === 0) offenders.push('无法从 src/ui/shell.js 读取 templateIds');
        for (const id of ids) {
            const rel = `templates/${id}.html`;
            if (!packaged.has(rel)) offenders.push(`缺少模板：${rel}`);
        }
    }

    if (offenders.length) {
        throw new Error(
            '安装 zip 运行闭包校验失败，已拦截打包：\n' +
            offenders.map((line) => `  ✗ ${line}`).join('\n') + '\n' +
            '安装 zip 必须包含 manifest 声明的 js/css、src/、templates/、vendor/、images/、styles/，以及所有相对 import 与模板。'
        );
    }
}

// 最小 ZIP 写入器（store 模式，不压缩）：Node 内置 zlib.crc32，无需第三方库。
function writeZip(files, target) {
    const enc = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { full, rel } of files) {
        const data = fs.readFileSync(full);
        const name = enc.encode(rel);
        const crc = zlib.crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, name, data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);

        offset += local.length + name.length + data.length;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.concat([...locals, ...centrals, end]));
}

const files = collectInstall();
assertPackageDocsClean(files);
assertRuntimeClosure(files);

const target = path.join(outDir, `Veridis-Rewrite-${version}.zip`);
writeZip(files, target);
console.log(`已生成：${target}`);
console.log(`文件数：${files.length}`);
console.log('style.css 形态：构建产物；styles/ 为唯一样式源码并随包附带');
console.log(files.map((f) => f.rel).join('\n'));
