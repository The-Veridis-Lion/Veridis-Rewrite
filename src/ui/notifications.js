// 只负责临时 toast 与共享风险弹窗的呈现，不负责其业务判断。
// 退场时长与 --blai-duration-fast 保持一致，避免动画未播完就被移除。
import { fadeOutThen, getFadeExitMs } from './motion.js';
import { withModalFocus } from './modalFocus.js';

let dialogSeq = 0;

// 语义类型 → Lucide 图标；默认 info。
const TOAST_ICONS = {
    success: 'blai-ico-circle-check',
    error: 'blai-ico-circle-x',
    warning: 'blai-ico-triangle-alert',
    info: 'blai-ico-info',
};

export function showToast(message, description, type = 'info') {
    $('.blai-toast').remove();
    const themeMode = String($('#blai-purifier-popup').attr('data-theme') || 'auto');
    const semantic = Object.hasOwn(TOAST_ICONS, type) ? type : 'info';
    const $toast = $(`<div class="blai-toast blai-scope" data-type="${semantic}" data-theme="${themeMode}" data-tt-mobile-surface="free-window" role="status" aria-live="polite"><i class="blai-ico ${TOAST_ICONS[semantic]}"></i><span class="blai-toast-text"></span></div>`);
    $toast.find('.blai-toast-text').text(String(message || ''));
    const hasDescription = description !== undefined && description !== null && String(description);
    if (hasDescription) {
        // 双行结构才分层字重：标题 600 / 副标题 400；单行提示保持默认 400。
        $toast.addClass('blai-toast-has-description');
        const $content = $('<div class="blai-toast-content"></div>');
        const $title = $toast.find('.blai-toast-text').detach().addClass('blai-toast-title');
        const $description = $('<span class="blai-toast-description"></span>').text(String(description));
        $content.append($title, $description);
        $toast.append($content);
    }
    $('body').append($toast);
    setTimeout(() => $toast.addClass('blai-show'), 10);
    setTimeout(() => {
        $toast.removeClass('blai-show');
        setTimeout(() => $toast.remove(), getFadeExitMs());
    }, 3000);
}

export function showRiskConfirmModal(message) {
    return new Promise((resolve) => {
        const $modal = $('#blai-risk-confirm-modal');
        let settled = false;
        const finish = (confirmed) => {
            if (settled) return;
            settled = true;
            $('#blai-risk-confirm-cancel, #blai-risk-confirm-ok').off('.blaiRiskConfirm');
            $modal.off('.blaiRiskConfirm');
            fadeOutThen($modal, () => {
                $modal.hide().attr('aria-hidden', 'true');
                releaseFocus();
                resolve(confirmed);
            });
        };

    $('#blai-risk-confirm-text').text(String(message || ''));
    $modal.css('display', 'flex').attr('aria-hidden', 'false');
    const releaseFocus = withModalFocus($modal.find('.blai-modal-card')[0], {
        initialFocus: () => $('#blai-risk-confirm-cancel')[0],
    });
    $('#blai-risk-confirm-cancel').on('click.blaiRiskConfirm', () => finish(false));
        $('#blai-risk-confirm-ok').on('click.blaiRiskConfirm', () => finish(true));
        $modal.on('click.blaiRiskConfirm', (event) => {
            if (event.target === $modal[0]) finish(false);
        });
    });
}

export function showRiskInfoModal(message) {
    const $modal = $('#blai-risk-info-modal');
    let settled = false;
    const close = () => {
        if (settled) return;
        settled = true;
        $('#blai-risk-info-close').off('.blaiRiskInfo');
        $modal.off('.blaiRiskInfo');
        fadeOutThen($modal, () => {
            $modal.hide().attr('aria-hidden', 'true');
            releaseFocus();
        });
    };

    $('#blai-risk-info-text').text(String(message || ''));
    $modal.css('display', 'flex').attr('aria-hidden', 'false');
    const releaseFocus = withModalFocus($modal.find('.blai-modal-card')[0], {
        initialFocus: () => $('#blai-risk-info-close')[0],
    });
    $('#blai-risk-info-close').on('click.blaiRiskInfo', close);
    $modal.on('click.blaiRiskInfo', (event) => {
        if (event.target === $modal[0]) close();
    });
}

// 插件内的统一对话框：原生 confirm/alert/prompt 会贴在浏览器窗口顶部，无法与插件界面对齐，
// 因此全部改走这套自适应弹窗，永远在视口正中。
function openPluginDialog({ title = '提示', message, value = null, placeholder = '', okText = '确定', cancelText = '取消', showCancel = true, danger = false, allowHtml = false }) {
    return new Promise((resolve) => {
        const theme = String($('#blai-purifier-popup').attr('data-theme') || 'auto');
        const titleId = `blai-plugin-dialog-title-${++dialogSeq}`;
        // 动态挂到 body，不继承插件面板的 blai-scope：必须自带作用域类，
        // 否则 --bg-surface 等主题 token 取不到，对话框卡片会变成透明。
        const $modal = $('<div class="blai-modal-shell blai-plugin-dialog blai-scope" role="presentation"></div>')
            .attr('data-theme', theme);
        const $card = $('<div class="blai-modal-card blai-plugin-dialog-card" role="dialog" aria-modal="true"></div>')
            .attr('aria-labelledby', titleId)
            .appendTo($modal);
        $('<h3 class="blai-dialog-title"></h3>').attr('id', titleId).text(String(title || '提示')).appendTo($card);
        const $text = $('<p class="blai-plugin-dialog-text blai-dialog-body-text"></p>').appendTo($card);
        // 只有调用方显式声明可信的硬编码文案时才渲染 HTML；默认仍走 text()，避免把用户输入当标记解析。
        if (allowHtml) $text.html(String(message || ''));
        else $text.text(String(message || ''));
        const $input = value === null
            ? null
            : $('<input type="text" class="blai-input blai-plugin-dialog-input">')
                .val(String(value))
                .attr('placeholder', placeholder)
                .appendTo($card);
        const $actions = $('<div class="blai-modal-actions"></div>').appendTo($card);
        if (showCancel) {
            $('<button type="button" class="blai-secondary-btn" data-dialog-result="cancel"></button>').text(cancelText).appendTo($actions);
        }
        $('<button type="button" class="blai-primary-btn" data-dialog-result="ok"></button>')
            .text(okText)
            .toggleClass('blai-danger-btn', danger === true)
            .appendTo($actions);

        let releaseFocus = () => {};
        let settled = false;
        const close = (result) => {
            if (settled) return;
            settled = true;
            $(document).off('keydown.blaiPluginDialog');
            fadeOutThen($modal, () => {
                $modal.remove();
                releaseFocus();
                resolve(result);
            });
        };
        // click + touchend 双通道：部分手机 WebView 的合成 click 会丢失，
        // 触摸时 touchend 先到即生效；settled 保证两个事件只处理一次。
        // 用显式 data 判定结果，不靠样式类反推：样式变化不能再改变按钮行为。
        // 关键：touchend 分支必须 preventDefault 掐断浏览器随后合成的那次 click。
        // 本按钮经 close() 同步移除（fadeOutThen 的 done 立即执行），若不拦截，
        // 合成 click 会落到原坐标下方的卡片 / 铅笔按钮上，误开别的分组编辑界面——
        // 这是「点删除却打开了另一分组编辑框」的根因。触摸通道接管后本就不再需要合成 click。
        $actions.on('click touchend', 'button', function (event) {
            if (event.type === 'touchend') event.preventDefault();
            const isOk = $(this).attr('data-dialog-result') === 'ok';
            if (!isOk) return close(value === null ? false : null);
            close(value === null ? true : String($input.val() || ''));
        });
        $modal.on('click', (event) => {
            if (event.target === $modal[0]) close(value === null ? false : null);
        });
        $(document).on('keydown.blaiPluginDialog', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close(value === null ? false : null);
            } else if (event.key === 'Enter' && value !== null) {
                event.preventDefault();
                close(String($input.val() || ''));
            }
        });

        $('body').append($modal);
        $modal.addClass('blai-is-open').css('display', 'flex');
        releaseFocus = withModalFocus($card[0], {
            initialFocus: () => ($input ? $input[0] : ($actions.find('.blai-secondary-btn')[0] || $actions.find('.blai-primary-btn')[0])),
        });
        if ($input) window.setTimeout(() => $input.trigger('select'), 20);
    });
}

export function showConfirmModal(message, options = {}) {
    return openPluginDialog({
        title: options.title || '请确认',
        message,
        okText: options.okText || '继续',
        cancelText: options.cancelText || '返回',
        danger: options.danger === true,
    });
}

// 未保存改动提醒：三选一，返回 'save' | 'discard' | 'cancel'（继续编辑）。
// 走与统一对话框相同的 blai-plugin-dialog 外观和 z-index，保证压在编辑弹窗之上。
export function showUnsavedChangesModal(message = '规则分组有未保存的改动。') {
    return new Promise((resolve) => {
        const theme = String($('#blai-purifier-popup').attr('data-theme') || 'auto');
        const titleId = `blai-plugin-dialog-title-${++dialogSeq}`;
        // 动态挂到 body，不继承插件面板的 blai-scope：必须自带作用域类，
        // 否则 --bg-surface 等主题 token 取不到，对话框卡片会变成透明。
        const $modal = $('<div class="blai-modal-shell blai-plugin-dialog blai-scope" role="presentation"></div>')
            .attr('data-theme', theme);
        const $card = $('<div class="blai-modal-card blai-plugin-dialog-card" role="dialog" aria-modal="true"></div>')
            .attr('aria-labelledby', titleId)
            .appendTo($modal);
        $('<h3 class="blai-dialog-title"></h3>').attr('id', titleId).text('未保存的改动').appendTo($card);
        $('<p class="blai-plugin-dialog-text blai-dialog-body-text"></p>').text(String(message || '')).appendTo($card);
        const $actions = $('<div class="blai-modal-actions"></div>').appendTo($card);
        // 三个按钮的返回值用 data-choice 显式声明，不靠 blai-danger-btn / blai-primary-btn
        // 这类样式类反推——「放弃改动」此前只挂了 secondary 类，被误判成 cancel（继续编辑），
        // 导致点了放弃却不关闭分组弹窗。样式与结果解耦后，改样式不会再改变行为。
        $('<button type="button" class="blai-secondary-btn" data-choice="cancel"></button>').text('继续').appendTo($actions);
        $('<button type="button" class="blai-secondary-btn" data-choice="discard"></button>').text('放弃').appendTo($actions);
        $('<button type="button" class="blai-primary-btn" data-choice="save"></button>').text('保存').appendTo($actions);

        let releaseFocus = () => {};
        let settled = false;
        const close = (result) => {
            if (settled) return;
            settled = true;
            $(document).off('keydown.blaiUnsavedChanges');
            fadeOutThen($modal, () => {
                $modal.remove();
                releaseFocus();
                resolve(result);
            });
        };
        $actions.on('click', 'button', function () {
            close($(this).attr('data-choice'));
        });
        $modal.on('click', (event) => {
            if (event.target === $modal[0]) close('cancel');
        });
        $(document).on('keydown.blaiUnsavedChanges', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close('cancel');
            }
        });

        $('body').append($modal);
        $modal.addClass('blai-is-open').css('display', 'flex');
        releaseFocus = withModalFocus($card[0], {
            initialFocus: () => $actions.find('[data-choice="cancel"]')[0],
        });
    });
}

export function showAlertModal(message, options = {}) {
    return openPluginDialog({ title: options.title || '提示', message, okText: options.okText || '知道了', showCancel: false, allowHtml: options.allowHtml === true });
}

export function showPromptModal(message, defaultValue = '', options = {}) {
    return openPluginDialog({
        title: options.title || '请输入',
        message,
        value: defaultValue,
        placeholder: options.placeholder || '',
        okText: options.okText || '保存',
        cancelText: options.cancelText || '返回',
    });
}
