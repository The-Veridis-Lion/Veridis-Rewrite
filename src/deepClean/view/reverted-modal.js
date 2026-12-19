/** 深度清理「已撤销改写」独立弹窗：与深度清理工作区同规格的大弹窗，逐条带来源与改写前后文本。 */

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

/** 打开弹窗；locate 回调用于点击某条后跳回正文对应改写项。 */
export function openDeepCleanRevertedModal(entries, locate, onCloseAll) {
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
            $item.append(`<div class="blai-deep-clean-reverted-item-head">
                <span class="blai-deep-clean-reverted-index">${index + 1}</span>
                <button type="button" class="blai-deep-clean-reverted-locate" data-index="${index}" aria-label="定位到该改写项" title="定位到该改写项"><i class="blai-ico blai-ico-arrow-right" aria-hidden="true"></i>定位</button>
            </div>`);
            const $texts = $('<div class="blai-deep-clean-reverted-texts"></div>').appendTo($item);
            $texts.append(`<div class="blai-deep-clean-reverted-text"><span class="blai-deep-clean-reverted-label">原改写</span><span class="blai-deep-clean-reverted-value is-new">${escapeHtml(entry.preview || '（空）')}</span></div>`);
            $texts.append(`<div class="blai-deep-clean-reverted-text"><span class="blai-deep-clean-reverted-label">保留原文</span><span class="blai-deep-clean-reverted-value is-old">${escapeHtml(entry.original || '（空）')}</span></div>`);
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

    $list.on('click', '.blai-deep-clean-reverted-locate', function () {
        const row = $(this).closest('.blai-deep-clean-reverted-item');
        const entry = row.data('entry');
        if (entry && typeof locate === 'function') locate(entry);
        closeDeepCleanRevertedModal();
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
