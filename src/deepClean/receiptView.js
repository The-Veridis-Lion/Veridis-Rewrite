// Transient save receipts. Bind paging to the rendered disclosure, never to a run or global cache.
import { deepCleanApplyResourceTypeLabel, deepCleanSafeHtml, formatDeepCleanError } from './workspaceView.js';

const statusLabels = { saved: '已保存', retained: '保持原文', review: '需复核', unconfirmed: '未确认' };
const pageSize = 50;

// Only an explicit pre-write rejection proves that the change was not saved.
// An accepted request with a later conflict (including V1 migration) takes precedence.
const rejected = {
    conflict: '内容已变化，请保留当前编辑并重新扫描',
    target_missing: '目标缺失或定位不明确，请检查对应内容是否仍然存在',
    missing_integrity: '缺少聊天版本标识，请在 Luker 中打开并保存该聊天后重新扫描',
    shujuku_validation: 'Shujuku 数据未通过校验，请检查对应表格和单元格',
};

function rejectedBeforeSave(unit) {
    return !unit.partialWrite && Object.hasOwn(rejected, unit.failureReason);
}

export function allWritesRejected(summary) {
    return summary.failedItemCount > 0 && !summary.appliedItemCount && !summary.unconfirmedItemCount
        && !!summary.failedUnits?.length && summary.failedUnits.every(rejectedBeforeSave);
}

function renderFailure(unit) {
    const unsaved = rejectedBeforeSave(unit);
    const advice = unsaved ? rejected[unit.failureReason]
        : unit.partialWrite ? '修改可能已部分生效。请保留当前编辑，重新加载并核对，不要重复应用'
            : '未能确认保存结果。请先核对实际内容，不要直接重复应用';
    const type = deepCleanApplyResourceTypeLabel(unit.resourceType);
    const resource = unit.resourceType === 'persona-settings' ? '用户人设' : `${type} · ${unit.resourceKey}`;
    const positions = unit.positions || [];
    const more = positions.length > 5 ? `另有 ${positions.length - 5} 项，请展开保存明细查看` : '';
    return `<li>
        <div class="blai-deep-clean-receipt-row">
            <strong>${deepCleanSafeHtml(resource)}</strong>
            <b class="${unsaved ? 'is-unsaved' : 'is-review'}">${unsaved ? '未保存' : '保存结果待确认'}</b>
        </div>
        ${positions.length ? `<p>${deepCleanSafeHtml(positions.slice(0, 5).join('、'))}${more ? '。' + more : ''}</p>` : ''}
        <p>${advice}</p>
        ${unit.error ? `<details><summary>查看错误详情<i class="fas fa-chevron-down" aria-hidden="true"></i></summary>
            <p>${deepCleanSafeHtml(formatDeepCleanError(unit.error))}</p></details>` : ''}
    </li>`;
}

export function renderFailedResources(summary) {
    if (!summary?.failedItemCount) return '';
    const units = summary.failedUnits?.filter(unit => unit.itemIndexes?.length !== 0);
    if (!units?.length) return '';
    return `<section class="blai-deep-clean-panel blai-deep-clean-failures" aria-labelledby="blai-deep-clean-completion-failures">
        <h2 id="blai-deep-clean-completion-failures" class="blai-deep-clean-panel-head">
            <span><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>需要复核的内容</span>
        </h2>
        <ul>${units.map(renderFailure).join('')}</ul>
    </section>`;
}

function countSummary(counts) {
    return Object.entries(statusLabels).filter(([key]) => counts[key])
        .map(([key, label]) => `<span class="is-${key}">${label} ${counts[key]} 项</span>`).join('');
}

export function renderSaveDetails(groups) {
    if (!groups?.length) return '';
    return `<details class="blai-deep-clean-panel" id="blai-deep-clean-saves">
        <summary>
            <span class="blai-deep-clean-panel-head">
                <span><i class="fas fa-list-check" aria-hidden="true"></i>保存明细</span>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </span>
            <small>按资源查看每项内容的位置和保存状态</small>
        </summary>
        ${groups.map((group, index) => `<details class="blai-deep-clean-save-group" data-receipt-group="${index}">
            <summary>
                <span class="blai-deep-clean-receipt-row">
                    <strong>${deepCleanSafeHtml(group.name || '其他内容')}</strong>
                    <i class="fas fa-chevron-down" aria-hidden="true"></i>
                </span>
                <span class="blai-deep-clean-receipt-counts">${countSummary(group.counts)}</span>
            </summary>
            <div></div>
        </details>`).join('')}
    </details>`;
}

function showReceiptPage(groups, group, page) {
    const items = groups[group.dataset.receiptGroup]?.items;
    const start = page * pageSize;
    if (!items || !Number.isInteger(page) || page < 0 || start >= items.length) return;
    const rows = items.slice(start, start + pageSize).map(({ position, status }) => `<li class="blai-deep-clean-receipt-row">
        <span>${deepCleanSafeHtml(position)}</span><b class="is-${status}">${statusLabels[status]}</b>
    </li>`);
    const navigation = items.length > pageSize ? `<nav aria-label="保存明细翻页">
        <button type="button" data-receipt-page="${page - 1}" ${page === 0 ? 'disabled' : ''}>上一页</button>
        <span>${page + 1} / ${Math.ceil(items.length / pageSize)}</span>
        <button type="button" data-receipt-page="${page + 1}" ${start + pageSize >= items.length ? 'disabled' : ''}>下一页</button>
    </nav>` : '';
    group.lastElementChild.innerHTML = `<ul tabindex="-1">${rows.join('')}</ul>${navigation}`;
}

export function bindSaveDetails(groups) {
    if (!groups?.length) return;
    const root = document.getElementById('blai-deep-clean-saves');
    if (!root) return;
    root.addEventListener('toggle', ({ target }) => {
        if (target.dataset.receiptGroup === undefined) return;
        if (target.open) showReceiptPage(groups, target, 0);
        else target.lastElementChild.replaceChildren();
    }, true);
    root.addEventListener('click', ({ target }) => {
        if (target.dataset.receiptPage === undefined) return;
        const group = target.closest('[data-receipt-group]');
        showReceiptPage(groups, group, Number(target.dataset.receiptPage));
        group.lastElementChild.firstElementChild?.focus({ preventScroll: true });
        group.scrollIntoView({ block: 'start' });
    });
}
