// Projects the current item, its editable differences and the next batch.
import { renderFullTextDiffBlocks } from '../diff/compare.js';
import { resolveDeepCleanFinalProposedText } from './aiProcessing.js';
import {
    getDeepCleanReviewEntry, getDeepCleanReviewPosition, resolveDeepCleanReviewedText, resolveDeepCleanReviewRunsText,
} from './review.js';
import { deepCleanBatchIdentity, deepCleanSafeHtml, setDeepCleanRunningHeader } from './workspaceView.js';
import { deepCleanLookaheadHtml } from './progressView.js';

function deepCleanProtectionLabel(item = {}) {
    return item.protectionReason === 'mvu'
        ? '疑似 MVU'
        : (item.protectionReason === 'ejs' ? '疑似 EJS' : '');
}

function renderDeepCleanReviewDocument(entry) {
    const renderRuns = (runs) => (runs || []).map((run) => {
        const text = deepCleanSafeHtml(run.text);
        return run.source === 'manual' ? `<span class="blai-deep-clean-review-manual">${text}</span>` : text;
    }).join('');
    const operations = entry.blocks.flatMap((block, blockIndex) => {
        if (block.type === 'equal') {
            const text = resolveDeepCleanReviewRunsText(block.runs);
            return text === '' ? [] : [{ type: 'equal', text, runs: block.runs, blockIndex, atomic: true }];
        }
        const oldText = resolveDeepCleanReviewRunsText(block.oldRuns);
        const newText = resolveDeepCleanReviewRunsText(block.newRuns);
        return [
            { type: 'delete', text: oldText, runs: block.oldRuns, blockIndex, branch: 'old', active: block.active, isEmpty: oldText === '', atomic: true, forceRender: oldText === '' },
            { type: 'insert', text: newText, runs: block.newRuns, blockIndex, branch: 'new', active: block.active, isEmpty: newText === '', atomic: true, forceRender: newText === '' },
        ];
    });
    const renderBranch = (operation) => {
        if (operation.type === 'equal') {
            return `<span
                class="blai-deep-clean-review-equal"
                data-deep-clean-review-equal-block-index="${operation.blockIndex}"
                tabindex="0"
                role="textbox"
                contenteditable="plaintext-only"
                aria-multiline="true"
                spellcheck="true"
                aria-label="未变化文本，可直接编辑"
            >${renderRuns(operation.runs)}</span>`;
        }
        const selected = operation.active === operation.branch;
        if (operation.isEmpty) {
            const label = operation.branch === 'old' ? '空原文' : '空净化后文本';
            return `<button
                class="blai-deep-clean-review-empty-branch is-${operation.branch} ${selected ? 'is-active' : 'is-inactive'}"
                type="button"
                data-deep-clean-review-empty-branch
                data-deep-clean-review-block-branch="${operation.branch}"
                data-deep-clean-review-block-index="${operation.blockIndex}"
                aria-pressed="${selected}"
                aria-label="${label}${selected ? '，已选择' : '，点击选择'}"
            >${operation.branch === 'old' ? (selected ? '不新增' : '放弃新增') : (selected ? '已删除' : '删除')}</button>`;
        }
        const tag = operation.branch === 'old'
            ? (selected ? 'span' : 'del')
            : 'ins';
        const label = operation.branch === 'old' ? '原文片段' : '净化后片段';
        return `<${tag}
            class="blai-deep-clean-review-fragment is-${operation.branch} ${selected ? 'is-active' : 'is-inactive'}"
            data-deep-clean-review-block-branch="${operation.branch}"
            data-deep-clean-review-block-index="${operation.blockIndex}"
            tabindex="0"
            role="${selected ? 'textbox' : 'button'}"
            ${selected ? 'contenteditable="plaintext-only" aria-multiline="true" spellcheck="true"' : ''}
            aria-label="${label}${selected ? '，已选择，可直接编辑' : '，点击选择'}"
        >${renderRuns(operation.runs)}</${tag}>`;
    };
    return renderFullTextDiffBlocks(operations, renderBranch, {
        normal: 'blai-deep-clean-review-normal',
        modified: 'blai-deep-clean-review-modified',
    });
}

function renderDeepCleanReviewViewSwitcher(viewMode) {
    return `<nav class="blai-deep-clean-option-choices blai-deep-clean-review-views" aria-label="审核视图">
        ${[
            ['review', '对照'],
            ['original', '原版'],
            ['cleaned', '净化后'],
            ['final', '最终'],
        ].map(([value, label]) => `<button
            type="button"
            data-deep-clean-review-view="${value}"
            aria-pressed="${viewMode === value}"
        >${label}</button>`).join('')}
    </nav>`;
}

function renderDeepCleanReviewView(session, itemIndex, item, entry, viewMode) {
    if (viewMode === 'review') {
        return `<div aria-label="全文差异审核">${renderDeepCleanReviewDocument(entry)}</div>`;
    }
    const [label, text] = viewMode === 'original' ? ['冻结原版', item.originalText]
        : viewMode === 'cleaned' ? ['初始净化后结果', resolveDeepCleanFinalProposedText(session.processedRun, itemIndex)]
            : ['当前最终结果', resolveDeepCleanReviewedText(session, itemIndex)];
    return `<div class="blai-deep-clean-review-projection" role="document" aria-label="${label}">${deepCleanSafeHtml(text)}</div>`;
}

function renderSource(item) {
    const { heading, text, icon } = deepCleanBatchIdentity(item);
    const name = deepCleanSafeHtml(heading || text);
    const label = icon ? `<i class="fas fa-${icon}" aria-hidden="true"></i> ${name}` : name;
    const source = (heading || text).length > 24
        ? `<details class="blai-deep-clean-source"><summary><span>${label}</span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary></details>`
        : `<h3>${label}</h3>`;
    return heading ? `${source}<span>${deepCleanSafeHtml(text)}</span>` : source;
}

function renderReviewItem(session, total, position) {
    const itemIndex = session.currentItemIndex;
    const item = session.processedRun?.contentItems?.[itemIndex];
    const entry = getDeepCleanReviewEntry(session, itemIndex);
    if (!item || !entry || position < 0) return '';
    const mode = ['original', 'cleaned', 'final'].includes(session.viewMode) ? session.viewMode : 'review';
    const protection = deepCleanProtectionLabel(item);
    const hints = {
        original: '扫描时的原文',
        cleaned: '初始净化结果，不含手动修改',
        final: '当前最终结果，包含手动修改',
        review: '<span class="is-old">原文</span><span class="is-new">净化后</span>点选要保留的文字，可直接编辑',
    };
    return `
        <header class="blai-deep-clean-panel-head">
            <h2><i class="fas fa-file-pen" aria-hidden="true"></i>内容审核</h2>
            ${renderDeepCleanReviewViewSwitcher(mode)}
        </header>
        <div class="blai-deep-clean-review-identity">
            ${renderSource(item)}
            ${protection ? `<span class="blai-deep-clean-review-protection">${protection}</span>` : ''}
        </div>
        <div class="blai-deep-clean-review-scroll">
            ${renderDeepCleanReviewView(session, itemIndex, item, entry, mode)}
        </div>
        <p class="blai-deep-clean-review-hint">${hints[mode]}</p>
        <nav class="blai-deep-clean-review-navigation" aria-label="审核内容项导航">
            <button type="button" data-deep-clean-review-nav="previous" ${position === 0 ? 'disabled' : ''}><i class="fas fa-arrow-left" aria-hidden="true"></i>上一个</button>
            <strong>${position + 1} / ${total}</strong>
            <button type="button" data-deep-clean-review-nav="next" ${position === total - 1 ? 'disabled' : ''}>下一个<i class="fas fa-arrow-right" aria-hidden="true"></i></button>
        </nav>`;
}

export function renderDeepCleanReview(session, lookaheadProgress = null) {
    if (!session) return;
    const total = session.reviewItemIndexes.length;
    const position = total ? getDeepCleanReviewPosition(session, session.currentItemIndex) : -1;
    const body = total ? renderReviewItem(session, total, position) : '<p class="blai-deep-clean-empty">本批没有需要审核的文本变更</p>';
    if (!body) return;
    setDeepCleanRunningHeader(true);
    $('#blai-deep-clean-live').text(`审核 ${position + 1} / ${total}`);
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-page blai-deep-clean-review-shell" aria-label="深度清理审核">
            <div class="blai-deep-clean-review-main">
                <section class="blai-deep-clean-panel blai-deep-clean-review-area">${body}</section>
                <aside id="blai-deep-clean-lookahead" class="blai-deep-clean-panel blai-deep-clean-batch-summary" aria-live="polite">${deepCleanLookaheadHtml(lookaheadProgress)}</aside>
            </div>
            <footer class="blai-deep-clean-selection-actions blai-deep-clean-review-apply">
                <p><i class="fas fa-layer-group" aria-hidden="true"></i>本批共 ${total} 个审核项，将一并应用</p>
                <button id="blai-deep-clean-apply" type="button"><i class="fas fa-check" aria-hidden="true"></i> 正式应用本批修改</button>
            </footer>
        </section>
    `);
}
