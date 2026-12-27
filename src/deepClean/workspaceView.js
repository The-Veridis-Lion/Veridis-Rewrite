// Shared workspace chrome and labels for all Deep Clean views.
import { closeModal, openModal } from '../ui/modal.js';
import { safeHtml } from '../ui/html.js';

export function deepCleanSafeHtml(value) {
    return safeHtml(String(value ?? ''));
}

export function renderOptionHelpButton(option, label) {
    const id = `blai-deep-clean-${option}-help`;
    return `<button id="${id}-toggle" class="blai-deep-clean-help-toggle" type="button" aria-label="${label}说明" aria-expanded="false" aria-controls="${id}">
        <i class="fas fa-circle-question" aria-hidden="true"></i>
    </button>`;
}

// Match the 51em container query in clean.css, including the user's font scale.
export function deepCleanWideLayout() {
    const content = $('#blai-deep-clean-content')[0];
    const width = content?.clientWidth;
    return width > 0 && width > 51 * parseFloat(getComputedStyle(content).fontSize);
}

// Localize only the error prefix. Resource names and review text may contain the same words.
export function formatDeepCleanError(message) {
    return String(message ?? '').replace(/^Deep Clean /u, '深度清理 · ');
}

export function setDeepCleanWorkspaceHeader(eyebrow, title, description, actionHtml = '', showTourHelp = false) {
    $('#blai-deep-clean-workspace .blai-deep-clean-eyebrow').text(eyebrow).prop('hidden', !eyebrow);
    $('#blai-deep-clean-title').text(title).prop('hidden', !title);
    $('#blai-deep-clean-description').text(description).prop('hidden', !description);
    $('#blai-deep-clean-help').prop('hidden', true);
    $('#blai-deep-clean-tour-help').prop('hidden', !showTourHelp);
    $('#blai-deep-clean-header-actions').html(actionHtml);
}

export function setDeepCleanRunningHeader(review = false) {
    const action = `<button id="blai-deep-clean-stop" class="blai-deep-clean-header-stop" type="button"><i class="fas fa-stop" aria-hidden="true"></i>${review ? '停止' : '停止处理'}</button>`;
    setDeepCleanWorkspaceHeader('', '深度清理', '', action);
    $('#blai-deep-clean-help').prop('hidden', review);
}

export function setDeepCleanClosableHeader(initialSelection = false) {
    const label = initialSelection ? '取消并关闭' : '关闭';
    const close = `<button id="blai-deep-clean-cancel" type="button" class="blai-global-icon-button" aria-label="${label}"><i class="fas fa-xmark" aria-hidden="true"></i></button>`;
    setDeepCleanWorkspaceHeader('', '深度清理', '', close, initialSelection);
}

export function deepCleanApplyResourceTypeLabel(resourceType) {
    return {
        character: '角色',
        'chat-branch': '聊天分支',
        'persona-settings': 'User 设定',
        'world-book': '世界书',
    }[resourceType] || resourceType;
}

export function openDeepCleanInitialSelection(options = {}) {
    openModal('#blai-deep-clean-workspace', {
        display: 'grid',
        closeOnBackdrop: false,
        focusSelector: '#blai-deep-clean-close, #blai-deep-clean-stop, [data-deep-clean-resource-tab], #blai-deep-clean-workspace',
        onRequestClose: options.onRequestClose,
    });
    if (options.preserveContent === true) return;
    setDeepCleanWorkspaceHeader('', '深度清理', '初始选择');
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-state blai-deep-clean-loading-state" aria-label="正在读取可选资源" role="status" aria-live="polite">
            <i class="fas fa-spinner fa-spin" aria-hidden="true"></i>
            <h3>正在读取可选资源</h3>
            <p>正在枚举角色、聊天、世界书与人设，请稍候。</p>
        </section>
    `);
}

export function closeDeepCleanWorkspace() {
    closeModal('#blai-deep-clean-workspace');
}

export { deepCleanBatchIdentity } from './itemIdentity.js';
