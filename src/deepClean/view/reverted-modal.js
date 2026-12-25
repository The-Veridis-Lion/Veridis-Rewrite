/** 深度清理「已撤销改写」独立弹窗：与深度清理工作区同规格的大弹窗，逐条带来源与保留原文。 */

const MODAL_ID = 'blai-deep-clean-reverted-modal';
const BACKDROP_ID = 'blai-deep-clean-reverted-backdrop';
const CLOSE_EVENT = 'blaiDeepCleanRevertedModal';
let closeAllHandler = null;

function escapeHtml(value = '') {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * 打开弹窗。
 * - entries：listRevertedBlocks 输出，含 original 与 snippet（完成态原文片段）。
 * - onUnrevert(entry)：就地恢复该条改写；返回 true 表示已处理，弹窗会移除该条。
 * - onCloseAll：叉号关闭整个深度清理的确认回调。
 * 「查看片段」在条目内就地展开原文片段，不关闭弹窗、不切条目、不动正文滚动。
 */
export function openDeepCleanRevertedModal(entries, onUnrevert, onCloseAll) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    closeDeepCleanRevertedModal();
    closeAllHandler = typeof onCloseAll === 'function' ? onCloseAll : null;

    const theme = String($('#blai-purifier-popup').attr('data-theme') || 'auto');
    // 独立遮罩铺满视口并压在深度清理工作区之上；卡片自身是 fixed 居中大弹窗，
    // 不能再像普通 .blai-modal-shell 那样靠自身背景当遮罩，否则卡片一收窄背景就漏出来。
    // 挂在 body 上、不在 #blai-purifier-popup 内，必须自带 blai-scope 才能拿到配色/尺寸 token，
    // 否则卡片背景、文字色全部回退成宿主默认值（表现为「没有背景色」）。
    const $backdrop = $(`<div id="${BACKDROP_ID}" class="blai-scope blai-deep-clean-reverted-backdrop blai-modal-shell" data-theme="${theme}" aria-hidden="true"></div>`);
    const $modal = $(`<div id="${MODAL_ID}" class="blai-scope blai-modal-shell blai-deep-clean-reverted-modal" role="presentation" data-theme="${theme}"></div>`);

    $modal.append(`<header class="blai-deep-clean-reverted-header">
        <button type="button" class="blai-deep-clean-reverted-back" aria-label="返回审核页" title="返回审核页"><i class="blai-ico blai-ico-chevron-left" aria-hidden="true"></i></button>
        <div class="blai-deep-clean-reverted-heading">
            <h3>已撤回改写</h3>
            <p>这些改写已撤回，执行时保留原文。</p>
        </div>
        <button type="button" class="blai-deep-clean-reverted-close" aria-label="关闭深度清理" title="关闭深度清理"><i class="blai-ico blai-ico-x" aria-hidden="true"></i></button>
    </header>`);

    const $list = $('<div class="blai-deep-clean-reverted-list" role="list"></div>').appendTo($modal);
    // 同一个标题只出一张卡片：把该标题下的全部改写项收进这张卡片，
    // 不再一条改写就重复一次标题。
    const groups = new Map();
    entries.forEach((entry) => {
        const title = String(entry.source || '未标注来源');
        if (!groups.has(title)) groups.set(title, []);
        groups.get(title).push(entry);
    });
    let itemIndex = 0;
    groups.forEach((groupEntries, title) => {
        const $card = $(`<section class="blai-deep-clean-reverted-card" role="listitem"></section>`).appendTo($list);
        $card.append(`<header class="blai-deep-clean-reverted-card-head">
            <i class="blai-ico blai-ico-map-pin" aria-hidden="true"></i>
            <h4>${escapeHtml(title)}</h4>
            <span class="blai-deep-clean-reverted-card-count">${groupEntries.length} 项</span>
        </header>`);
        const $body = $('<div class="blai-deep-clean-reverted-card-body"></div>').appendTo($card);
        groupEntries.forEach((entry) => {
            const index = itemIndex++;
            const $item = $(`<div class="blai-deep-clean-reverted-item"></div>`).appendTo($body);
            // 单行：序号弱化后与改写内容同排，查看片段与取消撤回成组靠右；展开片段仍在下方。
            $item.append(`<div class="blai-deep-clean-reverted-item-head">
                <span class="blai-deep-clean-reverted-index">${index + 1}</span>
                <div class="blai-deep-clean-reverted-original">${entry.rewriteHtml || '（空）'}</div>
                <span class="blai-deep-clean-reverted-actions">
                    <button type="button" class="blai-deep-clean-reverted-view" aria-expanded="false" aria-label="查看原文片段" title="查看该条所在的原文片段"><i class="blai-ico blai-ico-eye" aria-hidden="true"></i></button>
                    <button type="button" class="blai-deep-clean-reverted-unrevert" aria-label="取消撤回，恢复该条改写" title="取消撤回，恢复该条改写"><i class="blai-ico blai-ico-x" aria-hidden="true"></i></button>
                </span>
            </div>`);
            $item.append(`<div class="blai-deep-clean-reverted-snippet" hidden>${entry.snippetHtml || '（无上下文）'}</div>`);
            $item.data('entry', entry);
        });
    });

    // 返回箭头只关当前弹窗；叉号关整个深度清理，二次确认由调用方注入。
    $modal.on('click', '.blai-deep-clean-reverted-back', closeDeepCleanRevertedModal);
    $modal.on('click', '.blai-deep-clean-reverted-close', () => {
        if (closeAllHandler) closeAllHandler();
        else closeDeepCleanRevertedModal();
    });
    $backdrop.on('click', closeDeepCleanRevertedModal);

    // 显示范围：片段——就地展开/收起，不关弹窗、不切条目、不动正文滚动。
    $list.on('click', '.blai-deep-clean-reverted-view', function () {
        const $item = $(this).closest('.blai-deep-clean-reverted-item');
        const $snippet = $item.find('.blai-deep-clean-reverted-snippet');
        const willOpen = $snippet.prop('hidden') === true;
        $snippet.prop('hidden', !willOpen);
        $(this).attr('aria-expanded', String(willOpen));
    });

    // 取消撤回：就地恢复该条改写，成功后从列表移除；列表清空则弹窗作废。
    $list.on('click', '.blai-deep-clean-reverted-unrevert', function () {
        const $item = $(this).closest('.blai-deep-clean-reverted-item');
        const entry = $item.data('entry');
        if (entry && typeof onUnrevert === 'function' && onUnrevert(entry) !== true) return;
        const $card = $item.closest('.blai-deep-clean-reverted-card');
        $item.remove();
        const remaining = $card.find('.blai-deep-clean-reverted-item').length;
        if (remaining === 0) $card.remove();
        else $card.find('.blai-deep-clean-reverted-card-count').text(`${remaining} 项`);
        if ($list.find('.blai-deep-clean-reverted-item').length === 0) closeDeepCleanRevertedModal();
    });

    $(document).on(`keydown.${CLOSE_EVENT}`, (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeDeepCleanRevertedModal();
        }
    });

    $('body').append($backdrop).append($modal);
    $backdrop.addClass('blai-is-open').attr('aria-hidden', 'false');
    $modal.addClass('blai-is-open').attr('aria-hidden', 'false');
    $modal.find('.blai-deep-clean-reverted-close').trigger('focus');
}

export function closeDeepCleanRevertedModal() {
    const $modal = $(`#${MODAL_ID}`);
    if (!$modal.length) return;
    $(document).off(`.${CLOSE_EVENT}`);
    closeAllHandler = null;
    $(`#${BACKDROP_ID}`).remove();
    $modal.remove();
}
