/** view 的分块：preview。桌面/手机同一套两行顶栏：条目列表在左，条目导航与筛选在右；复选框在标题左侧。 */

import {
    filterDeepCleanPreviewItems,
    getRevertedBlockSet,
    isAiPreviewRelevant,
    isProgramPreviewRelevant,
    listRevertedBlocks,
    revertedBlockCount,
} from '../preview.js';
import { deepCleanSafeHtml, setDeepCleanWorkspaceHeader, deepCleanHeaderBackAction, deepCleanHeaderCloseAction } from './selection.js';
import { renderDiffChangeTag } from '../../diff/compare.js';
import { renderSentenceDiffDocument } from './previewSentence.js';
import { deepCleanRuntimeState } from '../state.js';
import { resolveReviewRunsText } from '../review.js';
import { syncDeepCleanPreviewTypography } from '../previewTypography.js';
import { scrollIntoContainer } from '../../ui/scrollContainer.js';

function previewKey(mode, itemIndex) {
    return `${mode}:${itemIndex}`;
}

function compactIdentity(item = {}) {
    const locator = item.locator || {};
    const hidden = item.isHidden === true ? ' · 已隐藏' : '';
    const number = Number.isInteger(locator.messageIndex) ? `消息 ${locator.messageIndex + 1}` : '聊天';
    if (item.kind === 'user-message') return `${number} · 用户${hidden}`;
    if (item.kind === 'assistant-swipe') {
        return `${number}${Number.isInteger(locator.swipeIndex) ? ` · Swipe ${locator.swipeIndex + 1}` : ''}${hidden}`;
    }
    if (item.kind === 'embedded-world-book-entry') return String(item.displayName || '世界书条目');
    if (item.kind === 'external-world-book-entry') {
        return `${item.displayName || '条目'}`;
    }
    return '内容项';
}

function characterName(run) {
    const key = String(run?.input?.characterKeys?.[0] || '');
    const characters = deepCleanRuntimeState.deepCleanSelection?.inventory?.characters;
    const character = Array.isArray(characters) ? characters.find((item) => item?.characterKey === key) : null;
    return character?.displayLabel || key || '未选择角色卡';
}

function filterCounts(preview) {
    return {
        all: preview.itemIndexes.length,
        program: preview.itemIndexes.filter((itemIndex) => isProgramPreviewRelevant(preview.run, itemIndex)).length,
        ai: preview.itemIndexes.filter((itemIndex) => isAiPreviewRelevant(preview.run, itemIndex)).length,
        included: preview.included.size,
        excluded: preview.skipped.size,
    };
}

function renderPreviewList(preview, items) {
    if (items.length === 0) return '<p class="blai-deep-clean-empty">当前筛选下没有条目。</p>';
    return items.map((itemIndex, listIndex) => {
        const item = preview.run.contentItems[itemIndex];
        const included = preview.included.has(itemIndex);
        const active = itemIndex === preview.currentItemIndex;
        return `
            <button type="button"
                class="blai-deep-clean-preview-row ${active ? 'is-active' : ''} ${included ? '' : 'is-skipped'}"
                data-deep-clean-preview-item="${itemIndex}"
                aria-current="${active ? 'true' : 'false'}"
                title="${deepCleanSafeHtml(compactIdentity(item))}">
                <span class="blai-deep-clean-preview-row-index">${listIndex + 1}</span>
                <span class="blai-deep-clean-preview-row-name">${deepCleanSafeHtml(compactIdentity(item))}</span>
                <i class="blai-ico ${included ? 'blai-ico-circle-check' : 'blai-ico-circle-minus'}" aria-hidden="true"></i>
            </button>`;
    }).join('');
}

/** 预览差异与透视净化共用 del/ins 标记契约：删除线 + 来源色底纹，不复用审核态的选中样式。
    每个改写项左侧的复选框默认勾选；取消勾选 = 该项撤销改写、保留原文。 */
/** 片段模式取改写项前后各一个自然段作为局部上下文，与净化对比同口径。
    按换行切段、不做句内分句：分句会把中文右引号 ” 切到孤立句，
    取「前一句」时只剩一个 ”、取「后一句」时丢掉右引号。 */
function localContextParagraph(text, { last = false } = {}) {
    const source = String(text || '');
    const paragraphs = source.split(/\r?\n/).map(part => part.trim()).filter(Boolean);
    return last ? paragraphs.slice(-1)[0] || '' : paragraphs[0] || '';
}

function renderPreviewDiffDocument(preview, reviewItem) {
    const section = preview.mode === 'ai' ? 'ai' : 'program';
    const itemIndex = preview.currentItemIndex;
    const reverted = getRevertedBlockSet(preview, itemIndex) || new Set();
    const blocks = reviewItem?.blocks || [];
    let changeIndex = -1;
    const renderChangeBlock = (block, blockIndex) => {
        changeIndex += 1;
        const isReverted = reverted.has(blockIndex);
        const oldText = resolveReviewRunsText(block.oldRuns);
        const newText = resolveReviewRunsText(block.newRuns);
        const checkId = `blai-preview-change-${itemIndex}-${blockIndex}`;
        const deleted = oldText ? renderDiffChangeTag('delete', deepCleanSafeHtml(oldText), section) : '';
        const body = isReverted
            ? renderDiffChangeTag('delete', deepCleanSafeHtml(oldText), section)
            : `${deleted}${renderDiffChangeTag('insert', deepCleanSafeHtml(newText), section)}`;
        // 容器是 white-space:pre-wrap：模板里的缩进/换行会被当作正文显示，必须零空白拼接。
        return `<span class="blai-deep-clean-preview-change ${isReverted ? 'is-reverted' : ''}" data-blai-preview-change-block="${blockIndex}" data-blai-preview-change-index="${changeIndex}">`
            + `<span class="blai-deep-clean-preview-change-check">`
            + `<input id="${checkId}" class="blai-check-native" type="checkbox" data-deep-clean-preview-change-check="${blockIndex}" ${isReverted ? '' : 'checked'} aria-label="启用第 ${changeIndex + 1} 项改写">`
            + `</span><span class="blai-deep-clean-preview-change-body">${body}</span></span>`;
    };

    if (preview.displayMode === 'full') {
        /* 按自然段分块，含改写的段落挂 is-changed 卡片标识（淡底 + 左侧线，对齐净化对比）。
           只把换行切出的「段」作为块级项，段内 equal / del / ins / 复选框仍是内联流式，
           不会像 flex column 逐 block 分块那样把每个改写项拉成独占一行。切段只在 equal 文本里做，
           diff 块自带复选框整体并入当前段，导航用的 data-blai-preview-change-* 原样保留。
           聚合必须只在 full 分支里做：changeIndex 由 renderChangeBlock 累加，若在这里先跑一遍
           再到片段分支渲染，会把片段模式的改写序号整体 +1。 */
        const paragraphs = [];
        let currentHtml = '';
        let currentHasChange = false;
        const flushParagraph = () => {
            if (!currentHtml) return;
            paragraphs.push({ html: currentHtml, hasChange: currentHasChange });
            currentHtml = '';
            currentHasChange = false;
        };
        blocks.forEach((block, blockIndex) => {
            if (block.type === 'equal') {
                const text = resolveReviewRunsText(block.runs);
                if (!text) return;
                text.split(/\r?\n/).forEach((line, lineIndex) => {
                    if (lineIndex > 0) flushParagraph();
                    if (line) currentHtml += `<span class="blai-deep-clean-preview-equal">${deepCleanSafeHtml(line)}</span>`;
                });
                return;
            }
            currentHtml += renderChangeBlock(block, blockIndex);
            currentHasChange = true;
        });
        flushParagraph();
        const paragraphHtml = paragraphs.map((paragraph) =>
            `<div class="blai-deep-clean-preview-paragraph${paragraph.hasChange ? ' is-changed' : ''}">${paragraph.html}</div>`,
        ).join('');
        return `<div class="blai-diff-full-text blai-deep-clean-preview-diff is-paragraphed">${paragraphHtml}</div>`;
    }
    if (preview.displayMode === 'sentence') return renderSentenceDiffDocument(blocks, renderChangeBlock);
    // 片段模式：每条改写单独成块，只带前后各一句上下文，复选框仍按原 blockIndex 工作。
    const snippets = [];
    blocks.forEach((block, index) => {
        if (block.type !== 'diff') return;
        const beforeBlock = blocks[index - 1];
        const afterBlock = blocks[index + 1];
        const before = beforeBlock?.type === 'equal'
            ? localContextParagraph(resolveReviewRunsText(beforeBlock.runs), { last: true }) : '';
        const after = afterBlock?.type === 'equal'
            ? localContextParagraph(resolveReviewRunsText(afterBlock.runs)) : '';
        const beforeHtml = before ? `<span class="blai-deep-clean-preview-equal">${deepCleanSafeHtml(before)}</span>` : '';
        const afterHtml = after ? `<span class="blai-deep-clean-preview-equal">${deepCleanSafeHtml(after)}</span>` : '';
        snippets.push(`<div class="blai-deep-clean-preview-snippet is-changed">${beforeHtml}${renderChangeBlock(block, index)}${afterHtml}</div>`);
    });
    return `<div class="blai-diff-full-text blai-deep-clean-preview-diff is-snippet">${snippets.join('')}</div>`;
}

function renderPreviewDocumentBody(preview, itemIndex, entry) {
    const item = preview.run.contentItems[itemIndex];
    if (!entry) {
        return '<p class="blai-deep-clean-empty">切换到「AI 预览」并点击「生成 AI 预览」。</p>';
    }
    if (entry.status === 'oversized') {
        return '<p class="blai-deep-clean-empty">这条内容过长，未生成 AI 预览；执行时会保持原文。</p>';
    }
    if (entry.status === 'failed') {
        return '<p class="blai-deep-clean-empty">AI 预览失败，暂按原文显示。可以重试，也可以继续执行。</p>';
    }
    if (preview.view === 'original') {
        return `<div class="blai-deep-clean-preview-projection">${deepCleanSafeHtml(item?.originalText || '')}</div>`;
    }
    if (preview.view === 'result') {
        return `<div class="blai-deep-clean-preview-projection">${deepCleanSafeHtml(entry.text)}</div>`;
    }
    const reviewItem = entry.session?.reviewItems?.[0];
    if (!reviewItem) return '<p class="blai-deep-clean-empty">暂时无法生成差异预览。</p>';
    return renderPreviewDiffDocument(preview, reviewItem);
}

function renderPreviewDocument(preview, itemIndex, entry) {
    if (preview.loadingKey === previewKey(preview.mode, itemIndex)) {
        // 同条目重新生成 / AI 重试：保留旧正文，只在上方加轻量提示，不整块擦掉。
        if (preview.loadingKind === 'refresh' && preview.loadingSnapshot) {
            return `<p class="blai-deep-clean-empty">正在重新生成…</p>`
                + renderPreviewDocumentBody(preview, itemIndex, preview.loadingSnapshot);
        }
        // 首次进入确实没有正文：用轻量准备提示，不再声称「正在生成」。
        return '<div class="blai-deep-clean-preview-loading"><i class="blai-ico blai-ico-loader-circle blai-ico-spin" aria-hidden="true"></i><p>正在准备预览…</p></div>';
    }
    return renderPreviewDocumentBody(preview, itemIndex, entry);
}

export function renderDeepCleanPreview(preview) {
    if (!preview) return;
    // 首次进入从独立设置读回片段 / 全文；之后同一会话内以 preview 为准，切条目不重置。
    if (preview.displayMode === undefined) preview.displayMode = syncDeepCleanPreviewTypography().viewMode;
    const content = document.getElementById('blai-deep-clean-content');
    // 整块重绘会丢失原生滚动位置；勾选与切条目都必须把这两处滚回原处。
    const oldList = content?.querySelector('.blai-deep-clean-preview-list');
    const oldDocument = content?.querySelector('.blai-deep-clean-preview-document');
    if (oldList) preview.listScrollTop = oldList.scrollTop;
    if (oldDocument) preview.documentScrollTop = oldDocument.scrollTop;

    const items = filterDeepCleanPreviewItems(preview);
    if (!items.includes(preview.currentItemIndex)) preview.currentItemIndex = items[0] ?? null;
    const position = items.indexOf(preview.currentItemIndex);
    const counts = filterCounts(preview);
    const canAi = isAiPreviewRelevant(preview.run, preview.currentItemIndex);
    const canProgram = isProgramPreviewRelevant(preview.run, preview.currentItemIndex);
    const entry = preview.currentItemIndex === null
        ? null
        : preview.diffCache.get(previewKey(preview.mode, preview.currentItemIndex))
            || (preview.loadingKind === 'refresh' ? preview.loadingSnapshot : null);
    const selectedCount = preview.included.size;
    const allBlocks = entry?.session?.reviewItems?.[0]?.blocks || [];
    const changeBlockIndexes = allBlocks
        .map((block, index) => (block.type === 'diff' ? index : -1))
        .filter(index => index >= 0);
    const blockCount = changeBlockIndexes.length;
    if (preview.changeIndex >= blockCount) preview.changeIndex = Math.max(0, blockCount - 1);
    const revertedEntries = listRevertedBlocks(preview);

    // 预览设置 ⋮ 与关闭叉号同在工作区顶栏右侧，⋮ 紧挨叉号左边。
    const settingsActionHtml = `
        <div class="blai-deep-clean-preview-settings-wrap">
            <button type="button" class="blai-deep-clean-preview-settings-trigger" data-deep-clean-preview-settings-toggle aria-haspopup="true" aria-expanded="false" aria-label="预览设置" title="预览设置"><i class="blai-ico blai-ico-ellipsis-vertical" aria-hidden="true"></i></button>
            <div class="blai-deep-clean-preview-filter-menu blai-deep-clean-preview-settings-menu" hidden>
                <button type="button" class="blai-deep-clean-preview-filter-option" data-deep-clean-preview-pref="deepCleanPreviewViewMode" title="切换为全文"><i class="blai-ico blai-ico-list" data-deep-clean-preview-pref-icon="viewMode" aria-hidden="true"></i><span data-deep-clean-preview-pref-text="viewMode">显示范围: 片段</span></button>
                <button type="button" class="blai-deep-clean-preview-filter-option" data-deep-clean-preview-pref="deepCleanPreviewFontSize" title="切换正文字号（片段与全文通用）"><i class="blai-ico blai-ico-type" aria-hidden="true"></i><span data-deep-clean-preview-pref-text="fontSize">字号大小: 标准</span></button>
                <button type="button" class="blai-deep-clean-preview-filter-option" data-deep-clean-preview-pref="deepCleanPreviewLineHeight" title="切换正文行距（片段与全文通用）"><i class="blai-ico blai-ico-text-select" aria-hidden="true"></i><span data-deep-clean-preview-pref-text="lineHeight">行高距离: 1.8</span></button>
                <button type="button" class="blai-deep-clean-preview-filter-option" data-deep-clean-preview-pref="deepCleanPreviewParagraphGap" title="切换段落间距（片段与全文通用）"><i class="blai-ico blai-ico-grip-horizontal" aria-hidden="true"></i><span data-deep-clean-preview-pref-text="paragraphGap">段落间距: 标准</span></button>
            </div>
        </div>`;
    setDeepCleanWorkspaceHeader(
        '预览并筛选',
        `角色卡: ${characterName(preview.run)}`,
        `${settingsActionHtml}${deepCleanHeaderCloseAction()}`,
        deepCleanHeaderBackAction('data-deep-clean-preview-back', '返回扫描结果'),
    );
    if (items.length === 0) {
        $('#blai-deep-clean-content').html(`
            <section class="blai-deep-clean-preview-preview-empty">
                <p class="blai-deep-clean-empty">当前筛选下没有条目。</p>
                <div class="blai-deep-clean-actions">
                    <button class="blai-deep-clean-secondary-action" type="button" data-deep-clean-preview-filter="all">查看全部</button>
                </div>
            </section>
        `);
        return;
    }

    const filters = [
        ['all', '全部', counts.all],
        ['program', '程序', counts.program],
        ['ai', 'AI', counts.ai],
        ['included', '勾选', counts.included],
        ['excluded', '排除', counts.excluded],
    ];
    const activeFilter = filters.find(([value]) => value === preview.filter) || filters[0];
    const generateButton = canAi && preview.mode === 'ai'
        ? `<button type="button" data-deep-clean-preview-generate-ai aria-label="${entry?.status === 'failed' ? '重试 AI 预览' : '生成 AI 预览'}" title="${entry?.status === 'failed' ? '重试 AI 预览' : '生成 AI 预览'}" ${preview.loadingKey ? 'disabled' : ''}>${entry?.status === 'failed' ? '重试' : '生成'}</button>`
        : '';
    const listOpen = preview.listOpen === true;
    const currentItem = preview.run.contentItems[preview.currentItemIndex];

    // 手机与桌面共用同一套顶栏结构：第一行列表 + 条目导航 + 筛选，第二行复选框 + 条目标题；
    // 正文下方细条只放改写项导航，两层导航不再按断点换位置。
    const itemNavHtml = () => `
        <nav class="blai-deep-clean-preview-item-nav" aria-label="条目导航">
            <button type="button" data-deep-clean-preview-nav="previous" aria-label="上一个条目" title="上一个条目" ${position <= 0 ? 'disabled' : ''}><i class="blai-ico blai-ico-chevron-left" aria-hidden="true"></i></button>
            <span class="blai-deep-clean-preview-item-step">${position + 1}/${items.length}</span>
            <button type="button" data-deep-clean-preview-nav="next" aria-label="下一个条目" title="下一个条目" ${position >= items.length - 1 ? 'disabled' : ''}><i class="blai-ico blai-ico-chevron-right" aria-hidden="true"></i></button>
        </nav>`;
    const entryBarHtml = () => `
        <div class="blai-deep-clean-preview-entry-bar">
            <label class="blai-deep-clean-preview-include" title="勾选后本条纳入本次清理，取消勾选则跳过"><input class="blai-check-native" type="checkbox" data-deep-clean-preview-include ${preview.included.has(preview.currentItemIndex) ? 'checked' : ''} aria-label="本条纳入清理"></label>
            <h3>条目 · ${deepCleanSafeHtml(compactIdentity(currentItem))}</h3>
            <div class="blai-deep-clean-preview-entry-trailing">${generateButton}</div>
        </div>`;
    const changeNavHtml = blockCount ? `
        <div class="blai-deep-clean-preview-change-nav" aria-label="改写项导航">
            <button type="button" data-deep-clean-preview-change="previous" aria-label="上一个改写项" title="上一个改写项"><i class="blai-ico blai-ico-chevron-left" aria-hidden="true"></i></button>
            <span class="blai-deep-clean-preview-change-counter">改写 ${preview.changeIndex + 1}/${blockCount}</span>
            <button type="button" data-deep-clean-preview-change="next" aria-label="下一个改写项" title="下一个改写项"><i class="blai-ico blai-ico-chevron-right" aria-hidden="true"></i></button>
        </div>` : '';

    $('#blai-deep-clean-content').html(`
        <div class="blai-deep-clean-preview ${listOpen ? 'is-list-open' : ''}">
            <header class="blai-deep-clean-preview-header">
                <div class="blai-deep-clean-preview-bar">
                    <button type="button" class="blai-deep-clean-preview-list-toggle" data-deep-clean-preview-list-toggle aria-expanded="${listOpen}" aria-label="${listOpen ? '收起' : '展开'}条目 ${items.length}" title="${listOpen ? '收起' : '展开'}条目 ${items.length}"><i class="blai-ico blai-ico-list" aria-hidden="true"></i><span class="blai-deep-clean-preview-list-label">条目 ${items.length}</span></button>
                    <div class="blai-deep-clean-preview-bar-trailing">
                        ${itemNavHtml()}
                        <div class="blai-deep-clean-preview-filter-wrap">
                            <button type="button" class="blai-deep-clean-preview-filter-trigger" data-deep-clean-preview-filter-trigger aria-haspopup="true" aria-expanded="false" aria-label="筛选：${activeFilter[1]} ${activeFilter[2]}"><i class="blai-ico blai-ico-filter" aria-hidden="true"></i><span class="blai-deep-clean-preview-filter-trigger-label">${activeFilter[1]}</span><span class="blai-deep-clean-preview-filter-trigger-count">${activeFilter[2]}</span><i class="blai-ico blai-ico-chevron-down" aria-hidden="true"></i></button>
                            <div class="blai-deep-clean-preview-filter-menu" hidden>
                                ${filters.map(([value, label, count]) => `<button type="button" class="blai-deep-clean-preview-filter-option" data-deep-clean-preview-filter="${value}" aria-pressed="${preview.filter === value}"><span>${label}</span><span class="blai-deep-clean-preview-filter-option-count">${count}</span></button>`).join('')}
                            </div>
                        </div>
                    </div>
                </div>
                ${entryBarHtml()}
            </header>
            ${listOpen ? `<nav class="blai-deep-clean-preview-list" aria-label="命中条目">${renderPreviewList(preview, items)}</nav>` : ''}
            <main class="blai-deep-clean-preview-detail">
                <div class="blai-deep-clean-preview-document" role="document">
                    ${renderPreviewDocument(preview, preview.currentItemIndex, entry)}
                </div>
            </main>
            <div class="blai-deep-clean-preview-toolbar">
                ${revertedEntries.length ? `<button class="blai-deep-clean-preview-reverted-open" type="button" data-deep-clean-preview-reverted-open aria-label="查看已撤回改写（${revertedEntries.length}）" title="查看已撤回改写（${revertedEntries.length}）"><i class="blai-ico blai-ico-rotate-ccw" aria-hidden="true"></i>已撤回 ${revertedEntries.length}</button>` : ''}
                <div class="blai-deep-clean-preview-nav-strip">
                    ${changeNavHtml}
                </div>
            </div>
            <footer class="blai-deep-clean-preview-actions">
                <span class="blai-deep-clean-preview-actions-spacer"></span>
                <button class="blai-deep-clean-secondary-action" type="button" data-deep-clean-preview-run-all aria-label="清理全部 ${preview.itemIndexes.length}" title="清理全部 ${preview.itemIndexes.length}">清理全部 ${preview.itemIndexes.length}</button>
                <button class="blai-deep-clean-primary-action" type="button" data-deep-clean-preview-run aria-label="清理所选 ${selectedCount}" title="清理所选 ${selectedCount}" ${selectedCount === 0 ? 'disabled' : ''}>清理所选 ${selectedCount}</button>
            </footer>
        </div>
    `);

    const list = content?.querySelector('.blai-deep-clean-preview-list');
    if (list) {
        list.scrollTop = Number(preview.listScrollTop) || 0;
        const active = list.querySelector('.blai-deep-clean-preview-row.is-active');
        if (active && preview.revealActiveRow === true) scrollIntoContainer(active, list, { block: 'nearest', behavior: 'auto' });
    }
    preview.revealActiveRow = false;
    const documentPane = content?.querySelector('.blai-deep-clean-preview-document');
    if (documentPane) documentPane.scrollTop = Number(preview.documentScrollTop) || 0;
    syncDeepCleanPreviewTypography();
}

/** 只重绘正文：显示范围三档切换不碰顶栏与菜单，滚动位置原地保留。 */
export function refreshDeepCleanPreviewDocument(preview) {
    if (!preview) return;
    const pane = document.querySelector('#blai-deep-clean-content .blai-deep-clean-preview-document');
    if (!pane) return;
    const scrollTop = pane.scrollTop;
    const entry = preview.currentItemIndex === null
        ? null
        : preview.diffCache.get(previewKey(preview.mode, preview.currentItemIndex))
            || (preview.loadingKind === 'refresh' ? preview.loadingSnapshot : null);
    pane.innerHTML = renderPreviewDocument(preview, preview.currentItemIndex, entry);
    pane.scrollTop = scrollTop;
    syncDeepCleanPreviewTypography();
}
