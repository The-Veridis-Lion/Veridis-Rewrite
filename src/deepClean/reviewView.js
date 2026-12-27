// Projects the current item, its editable differences and the next batch.
import { renderFullTextDiffBlocks } from '../diff/compare.js';
import { resolveDeepCleanFinalProposedText } from './aiProcessing.js';
import {
    getDeepCleanReviewCounts, getDeepCleanReviewEntry, getDeepCleanReviewPosition, markDeepCleanReviewItemViewed,
    resolveDeepCleanReviewedText, resolveDeepCleanReviewRunsText,
} from './review.js';
import { deepCleanBatchIdentity, deepCleanSafeHtml, renderOptionHelpButton, setDeepCleanRunningHeader } from './workspaceView.js';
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
            const label = operation.branch === 'old' ? (selected ? '不保留新增' : '放弃新增') : (selected ? '将删除' : '删除此处');
            return `<button
                class="blai-deep-clean-review-empty-branch is-${operation.branch} ${selected ? 'is-active' : 'is-inactive'}"
                type="button"
                data-deep-clean-review-empty-branch
                data-deep-clean-review-block-branch="${operation.branch}"
                data-deep-clean-review-block-index="${operation.blockIndex}"
                aria-pressed="${selected}"
            >${label}</button>`;
        }
        const tag = operation.branch === 'old'
            ? (selected ? 'span' : 'del')
            : 'ins';
        const label = operation.branch === 'old' ? '原文片段' : '改写结果片段';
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

const reviewModes = {
    review: ['对照编辑', '默认采用改写结果。点击划线文字可改选，保留的文字可直接编辑'],
    original: ['原始内容', '清理前的完整原文，仅供查看。切换到这里不会恢复原文'],
    cleaned: ['改写结果', '插件自动生成的结果，不含手动修改，仅供查看'],
    final: ['保存预览', '当前准备保存的完整内容，返回「对照编辑」可继续修改'],
};

function renderDeepCleanReviewViewSwitcher(viewMode) {
    return `<nav class="blai-deep-clean-option-choices blai-deep-clean-review-views" aria-label="审核视图">
        ${Object.entries(reviewModes).map(([value, [label]]) => `<button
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
    const text = viewMode === 'original' ? item.originalText
        : viewMode === 'cleaned' ? resolveDeepCleanFinalProposedText(session.processedRun, itemIndex)
            : resolveDeepCleanReviewedText(session, itemIndex);
    return `<div class="blai-deep-clean-review-projection" role="document" aria-label="${reviewModes[viewMode][0]}">${deepCleanSafeHtml(text)}</div>`;
}

function renderReviewTools() {
    return `<div class="blai-deep-clean-review-tools">
        <div class="blai-deep-clean-review-legend" role="group" aria-label="差异图例">
            <span class="is-old">原文</span><span class="is-new">改写结果</span>
            <s>不保留</s><span class="blai-deep-clean-review-manual">手动修改</span>
        </div>
        <div id="blai-deep-clean-review-shortcuts" role="group" aria-label="仅影响当前审核项">
            <button type="button" data-deep-clean-review-reset="original">本项保留原文</button>
            <button type="button" data-deep-clean-review-reset="cleaned">重新采用改写结果</button>
        </div>
    </div>`;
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
    return `
        <header class="blai-deep-clean-panel-head">
            <div class="blai-deep-clean-option-heading">
                <h2><i class="fas fa-file-pen" aria-hidden="true"></i>内容审核</h2>
                ${renderOptionHelpButton('review', '内容审核')}
            </div>
            ${mode === 'review' ? `<button id="blai-deep-clean-review-more" type="button" aria-expanded="false" aria-controls="blai-deep-clean-review-shortcuts">
                更多操作 <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </button>` : ''}
            ${renderDeepCleanReviewViewSwitcher(mode)}
        </header>
        <small class="blai-inline-help" id="blai-deep-clean-review-help" hidden>
            ${Object.values(reviewModes).map(([label, hint]) => `<span><b>${label}</b> ${hint}</span>`).join('')}
            <span>打开过的项目计为已查看。切换视图或翻页不会保存。整项操作只影响当前项。保存时包含未查看项，与原文相同的内容不写入</span>
        </small>
        <p class="blai-deep-clean-review-hint" role="status">${reviewModes[mode][1]}</p>
        ${mode === 'review' ? renderReviewTools() : ''}
        <div class="blai-deep-clean-review-identity">
            ${renderSource(item)}
            ${protection ? `<span class="blai-deep-clean-review-protection">${protection}</span>` : ''}
        </div>
        <div class="blai-deep-clean-review-scroll">
            ${renderDeepCleanReviewView(session, itemIndex, item, entry, mode)}
        </div>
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
    if (total && $('#blai-deep-clean-workspace').attr('aria-hidden') !== 'true') markDeepCleanReviewItemViewed(session);
    const { viewed, unviewed } = getDeepCleanReviewCounts(session);
    setDeepCleanRunningHeader(true);
    $('#blai-deep-clean-live').text(`审核 ${position + 1} / ${total}`);
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-page blai-deep-clean-review-shell" aria-label="深度清理审核">
            <div class="blai-deep-clean-review-main">
                <section class="blai-deep-clean-panel blai-deep-clean-review-area">${body}</section>
                <aside id="blai-deep-clean-lookahead" class="blai-deep-clean-panel blai-deep-clean-batch-summary" aria-live="polite">${deepCleanLookaheadHtml(lookaheadProgress)}</aside>
            </div>
            <footer class="blai-deep-clean-selection-actions blai-deep-clean-review-apply">
                <p><span>本批共 ${total} 项</span><span>已查看 ${viewed} 项</span><span>未查看 ${unviewed} 项</span></p>
                <button id="blai-deep-clean-apply" type="button"><i class="fas fa-check" aria-hidden="true"></i> 保存本批修改（${total} 项）</button>
            </footer>
        </section>
    `);
}
