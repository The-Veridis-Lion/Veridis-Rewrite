/**
 * 透视弹窗说明文案的唯一来源。
 * 界面只在对应场景显示一小段；完整流程由标题旁的「改写说明」气泡承载。
 */
import { escapeHtml } from './compare.js';

/** 来源图例的唯一模板：净化对比（含计数）与深度清理顶栏（不含计数）共用。 */
export function renderSourceLegend(items) {
    return items.map((item) => {
        const key = String(item.key || '');
        const className = ['blai-diff-source', item.key === 'original' ? 'blai-diff-source-original' : '', item.key === 'manual' ? 'blai-diff-source-manual' : ''].filter(Boolean).join(' ');
        const data = key ? ` data-blai-diff-source="${escapeHtml(key)}"` : '';
        const title = escapeHtml(item.title || item.label || '');
        const count = item.countId ? ` <span class="blai-diff-stat" id="${escapeHtml(item.countId)}">0</span>` : '';
        // 顶栏已靠文字色区分来源，不再画实心圆点；图例只留带色文字与计数。
        return `<span class="${className}"${data} title="${title}">${escapeHtml(item.label || '')}${count}</span>`;
    }).join('');
}

// 原文与手改都不计数，放一起；程序/AI 各自带计数，其和等于逐条定位的改写项总数。
const DIFF_SOURCE_LEGEND_ITEMS = [
    { key: 'original', label: '原文', title: '原文' },
    { key: 'manual', label: '手改', title: '插件改写后你在正文里的改动' },
    { key: 'program', label: '程序', title: '程序改写', countId: 'blai-diff-stat-program' },
    { key: 'ai', label: 'AI', title: 'AI 改写', countId: 'blai-diff-stat-ai' },
];

export function mountDiffSourceLegend() {
    const container = document.getElementById('blai-diff-sources');
    if (container) container.innerHTML = renderSourceLegend(DIFF_SOURCE_LEGEND_ITEMS);
}

const REWRITE_HELP_ROWS = [
    ['自动改写', 'AI 回复完成后，以净化前的文本为原文，按当前模式改写。'],
    ['新聊天旧消息', '没有改写记录时，可将当前正文记为原文并立即改写。'],
    ['撤回后重新净化', '以当前正文为输入，保留手改；该正文作为本次对比的原文。'],
    ['撤回所选', '只处理勾选项；与手改重叠或无法定位的项跳过。'],
    ['手改显示', '手改直接标在正文里；关闭编辑消息后统计，连续一段算 1 次，与回车次数无关。例如「123」改成「123abc」，abc 分 3 次输入仍算 1 次。'],
];

export function renderDiffRewriteHelpHtml() {
    return '<strong class="blai-info-popover-title">改写如何取文本</strong>'
        + REWRITE_HELP_ROWS.map(([label, detail]) => `<span><strong>${label}：</strong>${detail}</span>`).join('');
}

export function mountDiffRewriteHelp() {
    const panel = document.getElementById('blai-diff-rewrite-info-panel');
    if (panel) panel.innerHTML = renderDiffRewriteHelpHtml();
}

export function buildBaselineEmptyHtml() {
    return '<div class="blai-diff-empty">'
        + '<i class="blai-ico blai-ico-info" aria-hidden="true"></i>'
        + '<span class="blai-diff-empty-text">这条消息还没有改写记录。确定正文写好后，可以把它记为原文并立即改写：'
        + '<button id="blai-diff-baseline-btn" type="button" class="blai-icon-btn blai-diff-baseline-btn" aria-label="按当前正文建立净化基线" title="按当前正文建立净化基线">建立基线</button>'
        + '</span></div>';
}

export function buildRevertedEmptyHtml(currentText) {
    const state = currentText === 'original'
        ? '当前显示为原文。'
        : '当前文本与保留原文不同。';
    return '<div class="blai-diff-empty">'
        + '<i class="blai-ico blai-ico-shield-half" aria-hidden="true"></i>'
        + `<span class="blai-diff-empty-text">此消息已撤回并处于免净化保护状态，${state}重新净化会以当前正文为输入，保留你的手改。`
        + '点击 <span class="blai-diff-inline-action"><i class="blai-ico blai-ico-wand-sparkles blai-diff-inline-icon" aria-hidden="true"></i><span>重新净化文本</span></span>'
        + '</span></div>';
}

export function buildRevertedHistoryLostHtml() {
    return '<div class="blai-diff-empty">'
        + '<i class="blai-ico blai-ico-shield-half" aria-hidden="true"></i>'
        + '<span class="blai-diff-empty-text">历史对比文本已超出保留范围。重新净化会以当前正文为输入，保留你的手改。'
        + '点击 <span class="blai-diff-inline-action"><i class="blai-ico blai-ico-wand-sparkles blai-diff-inline-icon" aria-hidden="true"></i><span>重新净化文本</span></span>'
        + '</span></div>';
}

export const DIFF_PICK_HINT = '手改覆盖或无法定位的项会跳过，正文中的手改会保留。';
