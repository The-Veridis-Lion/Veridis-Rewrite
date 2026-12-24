/**
 * 图标构建器：从本地 devDependency lucide-static 读取 SVG，生成插件自包含的 Lucide 图标 CSS。
 *
 * 为什么构建期生成而不是运行时拉 CDN：
 * - 酒馆插件经常离线用、手机上通过 GitHub 链接安装，运行时请求会让图标位置先空白再闪现；
 * - 生成后的 CSS 是纯静态资源，随 style.css 一起进包，装完即用，零网络依赖。
 *
 * 跑法：npm install（首次）→ node build-icons.mjs → node <build-css.mjs>
 * 升级图标时只改 ICON_MAP，重新跑一次即可；不要手工编辑生成的 CSS。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'node_modules', 'lucide-static', 'icons');
const TOKENS = path.join(ROOT, 'styles', 'tokens');
const COMPONENTS = path.join(ROOT, 'styles', 'components');

// Font Awesome 旧类名 → lucide-static 文件名（不含 .svg）。
const ICON_MAP = {
    'fa-arrow-down': 'arrow-down',
    'fa-arrow-down-wide-short': 'arrow-down-wide-narrow',
    'fa-arrow-left': 'arrow-left',
    'fa-arrow-right': 'arrow-right',
    'fa-arrow-up': 'arrow-up',
    'fa-arrow-up-wide-short': 'arrow-up-wide-narrow',
    'fa-arrows-turn-right': 'corner-up-right',
    'fa-arrows-up-down': 'arrow-up-down',
    'fa-book-open': 'book-open',
    'fa-box-archive': 'archive',
    'fa-check': 'check',
    'fa-chevron-down': 'chevron-down',
    'fa-chevron-left': 'chevron-left',
    'fa-chevron-right': 'chevron-right',
    'fa-chevron-up': 'chevron-up',
    'fa-circle': 'circle',
    'fa-circle-check': 'circle-check',
    'fa-circle-chevron-down': 'chevron-down-circle',
    'fa-circle-exclamation': 'circle-alert',
    'fa-circle-half-stroke': 'sun-moon',
    'fa-circle-info': 'info',
    'fa-circle-minus': 'circle-minus',
    'fa-circle-question': 'circle-help',
    'fa-circle-xmark': 'circle-x',
    'fa-clock-rotate-left': 'history',
    'fa-clone': 'copy',
    'fa-cloud': 'cloud',
    'fa-code': 'code',
    'fa-comment-dots': 'message-circle-more',
    'fa-comments': 'messages-square',
    'fa-copy': 'copy',
    'fa-crosshairs': 'crosshair',
    'fa-download': 'download',
    'fa-ellipsis-vertical': 'ellipsis-vertical',
    'fa-eraser': 'eraser',
    'fa-expand': 'maximize',
    'fa-eye': 'eye',
    'fa-eye-slash': 'eye-off',
    'fa-file-arrow-down': 'file-down',
    'fa-file-export': 'file-output',
    'fa-file-import': 'file-input',
    'fa-file-lines': 'file-text',
    'fa-filter': 'filter',
    'fa-filter-circle-xmark': 'filter-x',
    'fa-folder-open': 'folder-open',
    'fa-folder-plus': 'folder-plus',
    'fa-font': 'type',
    'fa-gear': 'settings',
    'fa-gears': 'settings-2',
    'fa-globe': 'globe',
    'fa-grip-lines': 'grip-horizontal',
    'fa-grip-vertical': 'grip-vertical',
    'fa-inbox': 'inbox',
    'fa-info-circle': 'info',
    'fa-language': 'languages',
    'fa-list': 'list',
    'fa-list-check': 'list-check',
    'fa-list-ul': 'list',
    'fa-location-dot': 'map-pin',
    'fa-magnifying-glass': 'search',
    'fa-moon': 'moon',
    'fa-paperclip': 'paperclip',
    'fa-pen': 'pencil',
    'fa-pen-to-square': 'square-pen',
    'fa-plug': 'plug',
    'fa-plus': 'plus',
    'fa-puzzle-piece': 'puzzle',
    'fa-question': 'circle-help',
    'fa-right-left': 'arrow-left-right',
    'fa-rotate': 'rotate-cw',
    'fa-rotate-left': 'rotate-ccw',
    'fa-save': 'save',
    'fa-seedling': 'sprout',
    'fa-shield': 'shield',
    'fa-shield-halved': 'shield-half',
    'fa-sliders': 'sliders-horizontal',
    'fa-sort': 'arrow-up-down',
    'fa-spinner': 'loader-circle',
    'fa-square-check': 'square-check',
    'fa-square-minus': 'square-minus',
    'fa-sun': 'sun',
    'fa-table-cells-large': 'table-2',
    'fa-tags': 'tags',
    'fa-text-height': 'text-select',
    'fa-thumbtack': 'pin',
    'fa-times': 'x',
    'fa-trash': 'trash-2',
    'fa-trash-can': 'trash-2',
    'fa-triangle-exclamation': 'triangle-alert',
    'fa-user': 'user',
    'fa-vial': 'test-tube',
    'fa-wand-magic-sparkles': 'wand-sparkles',
    'fa-xmark': 'x',
};

// 没有对应旧 FA 类名、但插件确实在用的图标补在这里：
// chevron-up-circle 给酒馆抽屉展开态；link-2 给「词汇映射」入口（避免与已占用的 book-open / languages 重复）；
// folder-plus-corner 给首页「新建分组」。
const EXTRA_ICONS = ['chevron-up-circle', 'link-2', 'folder-plus-corner', 'search-check', 'chevrons-up-down'];
const names = [...new Set([...Object.values(ICON_MAP), ...EXTRA_ICONS])].sort();
const missing = names.filter((name) => !fs.existsSync(path.join(SRC, `${name}.svg`)));
if (missing.length) {
    console.error(`lucide-static 缺少图标：${missing.join(', ')}`);
    process.exit(1);
}

// 把 SVG 压成 mask 可用的 data URI：只留 viewBox/描边参数与图形节点，
// 去掉 width/height/class，颜色用 black（mask 只看 alpha），避免 '#xxxxxx' 硬编码颜色规则。
function toMaskUrl(name) {
    const raw = fs.readFileSync(path.join(SRC, `${name}.svg`), 'utf8');
    // lucide-static 每个文件开头都有 ISC 注释，必须先剥掉，否则外层 <svg> 匹配不到。
    const body = raw
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<svg\b[^>]*>/, '')
        .replace(/<\/svg>\s*$/, '')
        .replace(/currentColor/g, 'black')
        .replace(/\s+/g, ' ')
        .trim();
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`;
    const encoded = svg.replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, '%22');
    return `url("data:image/svg+xml,${encoded}")`;
}

// tokens 文件按字母分三片，单片体积压在 30KB 体积红线以内。
const chunks = [[], [], []];
names.forEach((name, i) => chunks[i % 3].push(name));

const header = `/* 本插件 UI 图标统一使用 Lucide（lucide-static）：由 build-icons.mjs 构建期内联为 data URI，运行时零请求。勿手改，升级请改 ICON_MAP / EXTRA_ICONS 后重新生成。 */\n:root {\n`;
chunks.forEach((group, idx) => {
    if (!group.length) return;
    const lines = group.map((name) => `    --blai-ico-${name}: ${toMaskUrl(name)};`);
    fs.writeFileSync(path.join(TOKENS, `04-icons-${idx + 1}.css`), `${header}${lines.join('\n')}\n}\n`, 'utf8');
});

const classLines = names.map((name) => `.blai-ico-${name} { --blai-ico: var(--blai-ico-${name}); }`);
const component = `/* 本插件 UI 图标统一使用 Lucide（lucide-static），由 build-icons.mjs 生成，勿手改。所有图标走 CSS mask，颜色继承 currentColor。 */
.blai-ico {
    display: inline-block;
    flex: 0 0 auto;
    /* UI 图标字号两档的通用档：跟随所在文字字号；强调档由导航 chevron 单独覆盖。 */
    width: var(--blai-icon-fs-follow);
    height: var(--blai-icon-fs-follow);
    vertical-align: var(--blai-icon-inline-shift);
    background-color: currentColor;
    -webkit-mask-image: var(--blai-ico, none);
    mask-image: var(--blai-ico, none);
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
    -webkit-mask-position: center;
    mask-position: center;
    -webkit-mask-size: contain;
    mask-size: contain;
}
.blai-ico-spin { animation: blai-ico-spin 1s linear infinite; }
@keyframes blai-ico-spin { to { transform: rotate(360deg); } }
${classLines.join('\n')}
`;
fs.writeFileSync(path.join(COMPONENTS, '00-icons.css'), component, 'utf8');

console.log(`生成 ${names.length} 个 Lucide 图标（3 个 token 分片 + 1 个组件文件）`);
for (const rel of [0, 1, 2].map((i) => `tokens/04-icons-${i + 1}.css`)) {
    console.log(`  ${rel}: ${fs.statSync(path.join(ROOT, 'styles', rel)).size} 字节`);
}
console.log(`  components/00-icons.css: ${fs.statSync(path.join(COMPONENTS, '00-icons.css')).size} 字节`);
