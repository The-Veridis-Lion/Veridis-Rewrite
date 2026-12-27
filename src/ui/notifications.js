// Owns transient toast and shared risk-dialog presentation only, not their business decisions.
import { closeModal, openModal } from './modal.js';

export function showToast(message, description) {
    $('.blai-toast').remove();
    const themeMode = String($('#blai-purifier-popup').attr('data-theme') || 'auto');
    // 替换为 100% 兼容的 fas fa-exclamation-circle 图标
    const $toast = $(`<div class="blai-toast" data-theme="${themeMode}" role="status" aria-live="polite"><i class="fas fa-exclamation-circle"></i><span class="blai-toast-text"></span></div>`);
    $toast.find('.blai-toast-text').text(String(message || ''));
    const hasDescription = description !== undefined && description !== null && String(description);
    if (hasDescription) {
        const $content = $('<div class="blai-toast-content"></div>');
        const $title = $toast.find('.blai-toast-text').detach().addClass('blai-toast-title');
        const $description = $('<span class="blai-toast-description"></span>').text(String(description));
        $content.append($title, $description);
        $toast.append($content);
    }
    $('body').append($toast);

    let remaining = hasDescription ? 8000 : 4000;
    let startedAt = Date.now();
    let hideTimer = null;
    let removalTimer = null;
    let dismissed = false;

    const dismiss = () => {
        if (dismissed) return;
        dismissed = true;
        window.clearTimeout(hideTimer);
        window.clearTimeout(removalTimer);
        $toast.removeClass('blai-show');
        removalTimer = window.setTimeout(() => $toast.remove(), 300);
    };
    const startTimer = () => {
        startedAt = Date.now();
        hideTimer = window.setTimeout(dismiss, remaining);
    };
    const pauseTimer = () => {
        if (dismissed || hideTimer === null) return;
        window.clearTimeout(hideTimer);
        hideTimer = null;
        remaining = Math.max(500, remaining - (Date.now() - startedAt));
    };
    const resumeTimer = () => {
        if (dismissed || hideTimer !== null) return;
        startTimer();
    };

    $toast.on('mouseenter focusin', pauseTimer);
    $toast.on('mouseleave focusout', resumeTimer);
    window.setTimeout(() => $toast.addClass('blai-show'), 10);
    startTimer();
}

export function confirmAction(message) {
    return showRiskConfirmModal(message);
}

const confirmations = [];

function presentConfirmation() {
    const current = confirmations[0];
    const unbind = () => {
        $('#blai-risk-confirm-cancel, #blai-risk-confirm-ok').off('.blaiRiskConfirm');
        if (current.discardLabel) $('#blai-risk-confirm-discard').off('.blaiRiskConfirm').prop('hidden', true);
        if (current.cancelLabel) $('#blai-risk-confirm-cancel').text('取消');
        if (current.confirmLabel) $('#blai-risk-confirm-ok').text('确定');
    };
    const finish = (confirmed) => {
        if (confirmations[0] !== current) return;
        confirmations.shift();
        unbind();
        closeModal('#blai-risk-confirm-modal');
        current.resolve(confirmed);
        if (confirmations.length) presentConfirmation();
    };

    $('#blai-risk-confirm-text').text(String(current.message || ''));
    if (current.discardLabel) $('#blai-risk-confirm-discard').prop('hidden', false)
        .text(current.discardLabel).on('click.blaiRiskConfirm', () => finish('discard'));
    if (current.cancelLabel) $('#blai-risk-confirm-cancel').text(current.cancelLabel);
    if (current.confirmLabel) $('#blai-risk-confirm-ok').text(current.confirmLabel);
    $('#blai-risk-confirm-cancel').on('click.blaiRiskConfirm', () => finish(false));
    $('#blai-risk-confirm-ok').on('click.blaiRiskConfirm', () => finish(true));
    openModal('#blai-risk-confirm-modal', {
        focusSelector: '#blai-risk-confirm-cancel',
        onRequestClose: () => finish(false),
        onDispose() {
            // Programmatic dismissal leaves the current request at the head.
            if (confirmations[0] !== current) return;
            unbind();
            for (const request of confirmations.splice(0)) request.resolve(false);
        },
    });
}

export function showRiskConfirmModal(message, { cancelLabel, confirmLabel, discardLabel } = {}) {
    return new Promise((resolve) => {
        confirmations.push({ message, cancelLabel, confirmLabel, discardLabel, resolve });
        if (confirmations.length === 1) presentConfirmation();
    });
}

export function showRiskInfoModal(message) {
    const $modal = $('#blai-risk-info-modal');
    const close = () => {
        $('#blai-risk-info-close').off('.blaiRiskInfo');
        closeModal($modal);
    };

    $('#blai-risk-info-text').text(String(message || ''));
    $('#blai-risk-info-close').on('click.blaiRiskInfo', close);
    openModal($modal, {
        focusSelector: '#blai-risk-info-close',
        onClose: close,
    });
}
