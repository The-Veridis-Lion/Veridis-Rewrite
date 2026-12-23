/**
 * 负责 Veridis 外壳创建、外壳级响应式页面投影，以及旧版插件
 * 外壳警告状态；功能专属业务状态属于功能模块。
 */
import { markPresetsUiDirty } from '../presets/state.js';
import { markRulesUiDirty } from '../rules/state.js';
import { logger } from '../log.js';
import { fadeOutThen } from './motion.js';
import { startNativeSelectEnhancer } from './nativeSelectMenu.js';
import { initModalScrimSync } from './modalScrim.js';
import { initViewportHeightLock } from './viewportLock.js';
import { initKeyboardAvoidance } from './keyboardAvoidance.js';

function applyTauriMobileSurface(selector, surface) {
    $(selector).attr('data-tt-mobile-surface', surface);
}

export function annotateTauriMobileSurfaces() {
    applyTauriMobileSurface('#blai-purifier-popup, #blai-deep-clean-workspace', 'fullscreen-window');
    applyTauriMobileSurface('.blai-modal-shell, #blai-rule-transfer-modal, #blai-diff-modal, #blai-loading-overlay', 'backdrop');
    applyTauriMobileSurface('.blai-modal-card:not(.blai-tour-card), .blai-transfer-content, .blai-diff-modal-card, .blai-loading-panel, .blai-scope-tag-editor-card', 'fullscreen-window');
    applyTauriMobileSurface('.blai-toast', 'free-window');
}

export function isLegacyPurifierDetected() {
    const hasLegacyDom = Boolean(
        document.getElementById('bl-purifier-popup')
        || document.getElementById('bl-wand-btn')
        || document.getElementById('bl-extension-settings-entry')
        || document.getElementById('bl-wand-btn-panel')
    );
    const hasLegacyScript = Array.from(document.scripts || [])
        .some((script) => /\/Veridis-Keyword-filtering-main\//i.test(String(script.src || '')));
    return hasLegacyDom || hasLegacyScript;
}

export function updateLegacyPurifierWarning() {
    const $warning = $('#blai-legacy-purifier-warning');
    if (!$warning.length) return false;
    const detected = isLegacyPurifierDetected();
    $warning.prop('hidden', !detected);
    return detected;
}

const responsivePageMetadata = {
    overview: {
        title: '首页',
        description: '管理预设、查看统计并编辑规则。',
    },
    ai: {
        title: 'AI',
        description: '配置 AI 改写、连接参数和全局提示词。',
    },
    clean: {
        title: '净化',
        description: '管理需要被改写或保护的 XML 标签范围及深度清理设置。',
    },
    bind: {
        title: '绑定',
        description: '',
    },
    tools: {
        title: '工具',
        description: '管理预设绑定、简繁转换及其他扩展功能。',
    },
    feedback: {
        title: '日志',
        description: '查看运行日志、模型返回和清理诊断，并提交匿名反馈。',
    },
};

// 切页是 fade through：旧页先淡出，新页等旧页退干净再淡入。
// 只保留一个待办切换；快速连点时旧任务作废，最终只留下最后一次的目标页。
let pendingPageSwap = null;

// 悬浮球收起→展开之间只留在内存里的页面会话：刷新浏览器自然清零，
// 不写 localStorage，也不影响球位置/开关那套镜像。
let rememberedPage = null;
const scrollByPage = new Map();

export function showResponsivePage(pageId = 'overview', options = {}) {
    const normalizedPage = responsivePageMetadata[pageId] ? pageId : 'overview';
    const restore = options.restore === true;
    const { title, description } = responsivePageMetadata[normalizedPage];
    const $popup = $('#blai-purifier-popup');
    if (!$popup.length) return;

    const $panels = $popup.find('.page-panel');
    $panels.each((_, panel) => {
        if (panel.dataset.blaiScrollBound === '1') return;
        panel.dataset.blaiScrollBound = '1';
        panel.addEventListener('scroll', () => {
            if (panel.dataset.page) scrollByPage.set(panel.dataset.page, panel.scrollTop || 0);
        }, { passive: true });
    });
    const current = $panels.filter('.active').get(0);
    if (current?.dataset.page) scrollByPage.set(current.dataset.page, current.scrollTop || 0);

    const $target = $panels.filter((_, node) => String(node.dataset.page || '') === normalizedPage);
    const previous = $panels.filter('.active').not($target).get(0) || null;

    if (pendingPageSwap) {
        pendingPageSwap.cancel();
        pendingPageSwap = null;
    }
    $panels.removeClass('blai-is-leaving blai-is-entering active');
    $target.addClass('active');
    if (restore) {
        // 恢复分支不改记忆，只把保存的滚动位置写回目标面板。
        if (rememberedPage?.page === normalizedPage) {
            $target.get(0).scrollTop = Number(rememberedPage.scrollTop) || 0;
        }
    } else {
        rememberedPage = { page: normalizedPage, scrollTop: scrollByPage.get(normalizedPage) || 0 };
    }
    $popup.find('.rail-btn, .nav-item').each(function() {
        $(this).toggleClass('active', String($(this).attr('data-page-target') || '') === normalizedPage);
    });
    // 手机底栏最右侧按钮获得焦点时，浏览器会把外壳横向滚几像素来“露出”按钮，
    // 即便 overflow:hidden 也会留下 scrollLeft，让整页内容看起来少了一截左边距。
    // 切页时显式归零，五页画布的四向留白才真正一致。
    $popup[0].scrollLeft = 0;

    // 当前页写到外壳属性上：样式据此把「全局顶栏 + 页内顶栏」合成一层
    // （首页与反馈页的两条分隔线中间夹着页内顶栏，视觉上是双层顶栏）。
    $popup.attr('data-active-page', normalizedPage);
    $popup.find('[data-title], #blai-responsive-title').text(title);
    $popup.find('#blai-responsive-description').text(description);

    if (!previous || previous === $target.get(0)) return;
    $target.addClass('blai-is-entering');
    let cancel = () => {};
    const swap = { cancel: () => cancel() };
    pendingPageSwap = swap;
    cancel = fadeOutThen(previous, () => {
        if (pendingPageSwap === swap) pendingPageSwap = null;
        // .active 已在点击当帧切走，退场结束只清掉淡出类即可让旧页退出布局。
        previous.classList.remove('blai-is-leaving');
    });
}

/** 悬浮球收起时调用：拿到当前页与最后滚动位置（隐藏面板的 scrollTop 可能归零，优先取滚动监听缓存）。 */
export function getResponsivePageSession() {
    if (!rememberedPage) return null;
    const active = document.querySelector('#blai-purifier-popup .page-panel.active');
    if (active?.dataset.page) {
        const saved = scrollByPage.get(active.dataset.page);
        rememberedPage = {
            ...rememberedPage,
            scrollTop: Number.isFinite(saved) ? saved : (active.scrollTop || 0),
        };
    }
    return { ...rememberedPage };
}

/** 悬浮球展开时调用：有会话就回到原页原位置，没有就回首页。 */
export function restoreResponsivePageSession(session) {
    if (!session || !responsivePageMetadata[session.page]) {
        showResponsivePage('overview', { restore: true });
        return;
    }
    showResponsivePage(session.page, { restore: true });
    const target = document.querySelector(`#blai-purifier-popup .page-panel[data-page="${session.page}"]`);
    if (target) target.scrollTop = Number(session.scrollTop) || 0;
}

export async function setupUI(renderTemplate, templateDirectory) {
    if (typeof renderTemplate !== 'function') {
        throw new TypeError('setupUI requires a SillyTavern template renderer');
    }
    if (typeof templateDirectory !== 'string' || !templateDirectory) {
        throw new TypeError('setupUI requires the current extension template directory');
    }
    logger.debug('[setupUI] 开始初始化 UI');
    $('#blai-purifier-popup, #blai-binding-history-modal, #blai-ai-generation-modal, #blai-ai-additional-modal, #blai-rule-edit-modal, #blai-risk-confirm-modal, #blai-risk-info-modal, #blai-deep-clean-backdrop, #blai-deep-clean-workspace, #blai-feedback-workspace, #blai-rule-transfer-modal, #blai-preset-import-choice-modal, #blai-rule-search-modal, #blai-scope-tags-modal, #blai-scope-tag-editor-modal, #blai-diff-modal, #blai-subrule-edit-modal, #blai-ai-prompt-modal, #blai-ai-prompt-guide-modal, #blai-ai-model-manage-modal, #blai-loading-overlay, #blai-ai-toast-container, .blai-toast, #blai-mini-ball').remove();

    const ensureExtensionPanelEntry = () => {
        if ($('#blai-extension-settings-entry').length || !$('#extensions_settings').length) return;
        $('#extensions_settings').append(`
            <div id="blai-extension-settings-entry" class="inline-drawer blai-extension-settings-entry">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>词汇映射</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down interactable" aria-hidden="true"></div>
                </div>
                <div class="inline-drawer-content">
                    <button id="blai-wand-btn-panel" type="button" class="menu_button blai-extension-open-btn" aria-label="打开词汇映射" title="打开词汇映射">
                        <i class="blai-ico blai-ico-link-2 "></i>
                        <span>词汇映射</span>
                    </button>
                </div>
            </div>
        `);
    };

    if (!$('#blai-wand-btn').length) {
        $('#data_bank_wand_container').append(`
            <div id="blai-wand-btn" class="list-group-item flex-container flexGap5" title="打开词汇映射">
                <div class=" blai-ico blai-ico-link-2 extensionsMenuExtensionButton"></div><span>词汇映射</span>
            </div>`);
    }
    ensureExtensionPanelEntry();
    window.setTimeout(ensureExtensionPanelEntry, 500);

    const templateData = { logoUrl: new URL('../../images/veridis-logo.png', import.meta.url).href };
    const templateIds = [
        'purifier-shell',
        'purifier-page-overview',
        'purifier-page-ai',
        'purifier-page-clean',
        'purifier-page-tools',
        'purifier-modals',
        'purifier-prompt-guide',
        'purifier-diff',
        'purifier-forms',
    ];
    const rendered = await Promise.all(templateIds.map((id) => renderTemplate(templateDirectory, id, templateData, false, false)));
    // 宿主的渲染函数吞掉加载异常后返回 undefined；不显式拦下会拼出缺半边的 UI。
    const failedIds = templateIds.filter((_, index) => typeof rendered[index] !== 'string');
    if (failedIds.length > 0) {
        throw new Error(`模板渲染失败：${failedIds.join(', ')}`);
    }

    // 页面片段先装进脱离文档的外壳，再与弹窗一起一次性挂到 body：
    // 弹窗必须是 #blai-purifier-popup 的后续 body 直属兄弟，否则 backdrop-filter 会让 fixed 遮罩失效。
    const $shell = $(rendered[0]);
    $shell.find('.pages').prepend(rendered.slice(1, 5).join(''));
    $('body').append($shell).append(rendered.slice(5).join(''));
    updateLegacyPurifierWarning();
    window.setTimeout(updateLegacyPurifierWarning, 800);
    markRulesUiDirty(true);
    markPresetsUiDirty(true);
    annotateTauriMobileSurfaces();
    startNativeSelectEnhancer();
    initModalScrimSync();
    initViewportHeightLock();
    initKeyboardAvoidance();
}
