/**
 * 提交前闸门：暂存的普通源码/文档超过 30000 字节（30KB）就拒绝提交；
 * 只按字节判定。
 * 同时拦截横向省略号图标引用，统一成竖向省略号 ⋮，并校验 JS/MJS 语法。
 * 跳过 lockfile、构建产物、vendor 与二进制资源；工作台模板已拆成 templates/purifier-*.html，
 * 每个片段都受同一红线约束，不再有基线豁免。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const MAX_BYTES = 30000;
const BASELINE_EXEMPT = new Set();
const HORIZONTAL_ELLIPSIS_RE = /fa-ellipsis(?:-h|-horizontal)?(?![-\w])/g;
const ICON_SOURCE_RE = /\.(?:js|mjs|html|css)$/i;
const JS_SOURCE_RE = /\.(?:js|mjs)$/i;

function isSkipped(rel) {
    if (BASELINE_EXEMPT.has(rel)) return true;
    if (rel.endsWith('.map') || rel === 'style.css') return true;
    if (/^(vendor|images|shots)\//.test(rel)) return true;
    if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(rel)) return true;
    return false;
}

const listed = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM', '-z'], { encoding: 'utf8' });
if (listed.status !== 0) {
    console.error('体积闸门无法读取暂存文件：' + (listed.stderr || '').trim());
    process.exit(1);
}
const staged = listed.stdout.split('\0').filter(Boolean);
const violations = [];
const iconViolations = [];
const syntaxViolations = [];
for (const rel of staged) {
    if (isSkipped(rel) || !fs.existsSync(rel)) continue;
    const bytes = fs.statSync(rel).size;
    if (bytes > MAX_BYTES) violations.push(`  ${rel}：${bytes} 字节，超过 30000 字节 / 30KB 红线`);
    if (JS_SOURCE_RE.test(rel)) {
        const check = spawnSync(process.execPath, ['--check', rel], { encoding: 'utf8' });
        if (check.status !== 0) {
            const detail = (check.stderr || '').trim().split('\n').find((line) => line.includes('Error')) || '无法解析';
            syntaxViolations.push(`  ${rel}：${detail.trim()}`);
        }
    }
    // 钩子自身与文档会写出被拦的类名，不算 UI 引用。
    if (rel === 'pre-commit-size.mjs' || !ICON_SOURCE_RE.test(rel)) continue;
    const text = fs.readFileSync(rel, 'utf8');
    for (const match of text.matchAll(HORIZONTAL_ELLIPSIS_RE)) {
        const line = text.slice(0, match.index).split('\n').length;
        iconViolations.push(`  ${rel}:${line} 使用了横向省略号 ${match[0]}；请换成竖向的省略号 ⋮（fa-ellipsis-vertical）。`);
    }
}
if (syntaxViolations.length > 0) {
    console.error('提交被语法闸门拦下（JS/MJS 解析失败）：\n' + syntaxViolations.join('\n'));
    process.exit(1);
}
if (violations.length > 0) {
    console.error('提交被体积闸门拦下：\n' + violations.join('\n')
        + '\n建议按照职责拆分文件（不要压缩空白或改扩展名绕过）。');
    process.exit(1);
}
if (iconViolations.length > 0) {
    console.error('提交被图标闸门拦下：\n' + [...new Set(iconViolations)].join('\n'));
    process.exit(1);
}
