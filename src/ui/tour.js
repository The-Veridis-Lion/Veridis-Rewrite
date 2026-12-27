import { showResponsivePage } from './shell.js';
import { safeHtml as escapeHtml } from './html.js';
import { getAppContext } from '../host/appContext.js';
import { extensionName } from '../settings/defaults.js';

let activeTour = null;

function guidedTourSeen(kind) {
    const { extension_settings } = getAppContext();
    const seen = extension_settings[extensionName].guidedTourSeen;
    return kind === 'main' ? seen.main : seen.deepClean;
}

function markGuidedTourSeen(kind) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const seen = extension_settings[extensionName].guidedTourSeen;
    if (kind === 'main') seen.main = true;
    else if (kind === 'deep-clean') seen.deepClean = true;
    else throw new TypeError(`Unknown AI八股智能替换 guided tour: ${kind}`);
    saveSettingsDebounced();
}

function currentMainPage() {
    return document.querySelector('#blai-purifier-popup .page-panel.active')?.getAttribute('data-page') || 'overview';
}

function isPhone() {
    return window.matchMedia?.('(max-width: 600px)').matches === true;
}

function activeNavigationTarget() {
    return isPhone()
        ? document.querySelector('#blai-purifier-popup .bottom-nav')
        : document.querySelector('#blai-purifier-popup .rail');
}

function toolsPageTourTarget() {
    return isPhone()
        ? document.querySelector('#blai-purifier-popup .bottom-nav [data-page-target="tools"]')
        : document.querySelector('#blai-purifier-popup .rail [data-page-target="tools"]');
}

function currentRulesetTourTarget() {
    return document.querySelector('#blai-preset-select')?.closest('.blai-home-dataset-row');
}

function ruleToolsTourTarget() {
    return document.querySelector('#blai-open-new-rule-btn')?.closest('.blai-home-toolbar');
}

function deepCleanLaunchTourTarget() {
    return document.querySelector('#blai-deep-clean-btn')?.closest('.blai-clean-danger-content');
}

function deepCleanFinalSelectionTourTarget() {
    return document.querySelector('#blai-deep-clean-final-title')?.closest('.blai-deep-clean-main');
}

function deepCleanPresetTourTarget() {
    return document.querySelector('[data-deep-clean-option="presetName"]')?.closest('.blai-deep-clean-option');
}

function deepCleanOptionsTourTarget() {
    return document.querySelector('#blai-deep-clean-options-title')?.closest('.blai-deep-clean-section');
}

function createThemedTourLayer() {
    const theme = document.getElementById('blai-purifier-popup')?.getAttribute('data-theme');
    if (!['auto', 'light', 'dark'].includes(theme)) {
        throw new Error('AI八股智能替换 主界面未提供有效主题，无法创建导览图层。');
    }
    const layer = document.createElement('div');
    layer.id = 'blai-tour-layer';
    layer.className = 'blai-tour-layer blai-modal-shell blai-is-open';
    layer.setAttribute('data-theme', theme);
    layer.addEventListener('cancel', finishOrSkip);
    document.body.append(layer);
    return layer;
}

function tourError(operation, error) {
    const launcher = activeTour?.launcher;
    const restore = activeTour?.kind === 'deep-clean' ? activeTour.controlsWasOpen : undefined;
    const previousPage = activeTour?.previousPage;
    closeGuidedTour({ restore: false });
    if (previousPage) showResponsivePage(previousPage);
    if (restore !== undefined && document.getElementById('blai-deep-clean-controls')) {
        document.getElementById('blai-deep-clean-controls').open = restore;
    }
    let layer;
    try {
        layer = createThemedTourLayer();
    } catch (themeError) {
        throw new Error(`${operation}，且无法显示错误信息：${themeError.message}`);
    }
    layer.innerHTML = `<section class="blai-tour-card blai-modal-card blai-tour-centered" role="alertdialog" aria-modal="true" aria-labelledby="blai-tour-error-title"><p class="blai-tour-kicker">导览无法继续</p><h2 id="blai-tour-error-title">${escapeHtml(operation)}</h2><p>${escapeHtml(error instanceof Error ? error.message : error)}</p><div class="blai-tour-actions"><button type="button" data-tour-action="close-error">关闭</button></div></section>`;
    layer.querySelector('button')?.focus();
    layer.addEventListener('click', (event) => {
        if (event.target.closest('[data-tour-action="close-error"]')) closeGuidedTour({ restore: false });
    });
    document.addEventListener('keydown', onTourKeydown, true);
}

function requiredTarget(step) {
    if (step.previewTarget) return document.querySelector(step.previewTarget);
    const target = typeof step.target === 'function' ? step.target() : document.querySelector(step.target);
    if (!target) throw new Error(`无法定位「${step.title}」所需的界面目标。`);
    return target;
}

const mainSteps = [
    { title: 'AI八股智能替换 的四个区域', badge: '基础', body: '在「规则」管理规则集，在「AI」配置模型和生成参数。「净化」管理标签范围和深度清理，「设置」提供绑定、诊断和第三方集成。', target: activeNavigationTarget },
    { page: 'overview', title: '当前规则集', badge: '基础', body: '这里显示当前查看和使用的净化规则集。\n\n新安装默认启用内置「默认规则集」；它不能删除或重命名，部分风格子规则默认关闭，可按需启用。', target: currentRulesetTourTarget },
    { page: 'overview', title: '导入规则集', badge: '基础', body: '导入规则集会带入规则和提示词，你的 API 预设和生成参数保持不变。', target: '#blai-preset-import' },
    { page: 'overview', title: '编辑规则', badge: '基础', body: '点「添加」新建规则组。点组名或开关可启停整组，点条数展开全部映射。点映射编辑，改完依次点「保存条目」「保存合集」。\n\n在「规则集提示词」中填写这套规则共用的改写要求。修改规则或提示词后会显示「未保存」，点击页顶「保存规则集」即可。点「编辑分组」可批量选择。', target: ruleToolsTourTarget },
    { page: 'ai', title: 'AI 改写', badge: '按需', body: '先在「改写设置」中打开「启用改写」。再到「API 连接」选择供应商，填入 API Key 后刷新并选择模型。自定义连接还需填写 Base URL。\n\n启用 AI 改写的规则会使用这里配置的连接和模型。\n\n内置规则集默认处理 <content> 范围；正文没有该标签时，将「XML 处理触发范围」留空可在消息结束后处理整条回复。', target: '#blai-ai-connection-title' },
    { page: 'ai', title: '生成参数', badge: '高级', body: '普通改写和深度清理共用当前 AI 设置。调整温度、Max Tokens、重试或批量等参数后，点击页顶的「保存预设」。切换规则集不会改变这些参数。', target: '#blai-ai-generation-section' },
    { page: 'clean', title: '标签作用范围', badge: '可选', body: '这个设置用于限制 XML 标签内容的净化范围。\n\n「保护特定标签」会排除启用标签中的内容；「净化特定标签」只处理启用标签中的内容。\n\n在「保护特定标签」模式下，如果没有启用任何标签，不会额外限制净化范围，普通内容会照常净化。', target: '#blai-clean-scope-title' },
    { page: 'clean', title: '深度清理', badge: '高级', body: '深度清理批量处理已有的角色、聊天分支、User 设定、世界书和相关数据。\n\n第一次打开深度清理时会显示独立导览。', target: deepCleanLaunchTourTarget },
    { page: 'tools', title: '设置', badge: '高级 / 按需', body: '在这里绑定规则集、调整字号和净化结果楼层数，或开启输入框 AI 改写按钮和 Shujuku 数据库自动净化。', target: toolsPageTourTarget },
    { page: 'tools', title: '净化结果楼层数', badge: '按需', body: '这里设置可以查看多少个最近楼层的插件净化结果。\n\n例如设置为 5 条时，会保留最近 5 个可追踪楼层的结果。从助手消息旁的「改动明细」按钮进入，可查看处理差异。\n\n这个设置只控制净化结果的保留 / 查看范围，不会改变净化规则本身。', target: 'label[for="blai-diff-limit-input"]' },
    { page: 'tools', title: '诊断中心', badge: '排查问题', body: '一个入口集中查看运行日志、AI 上下文和深度清理诊断。\n\n「AI 上下文」可切换普通改写和深度清理，分别查看、导出或清除最近的通信。导出文件可能包含私人内容，请谨慎分享。', target: '.blai-tools-diagnostics-section' },
    { title: 'AI八股智能替换 界面导览完成', body: '「规则」管理规则集\n「AI」配置模型和生成参数\n「净化」管理标签范围和深度清理\n「设置」管理绑定、诊断和第三方集成', centered: true, finish: '完成导览' },
];

const deepCleanSteps = [
    { title: '深度清理的两种处理路径', body: '深度清理可以只运行程序规则，也可以在程序处理后继续执行 AI 改写和人工审查。', centered: true, extra: '<div class="blai-tour-paths"><div><strong>程序处理</strong><span>基础净化规则集 → 仅程序 → 直接应用 → 扫描确认 → 处理并保存</span><small>执行确定性的程序规则，例如格式整理、标签处理和固定替换。扫描确认后，处理结果会按批直接写入对应资源。</small></div><div><strong>程序 + AI</strong><span>创作类规则集 → 程序 + AI → 扫描 → 处理 → 审查 → 选择 / 手工修改 → 正式应用</span><small>程序处理后继续进行 AI 改写，并进入审查界面。审查中可以选择不同结果或直接修改最终文本。</small></div></div>' },
    { title: '选择资源', body: '在角色、聊天分支、User 设定和世界书中分别勾选。勾选角色不会自动选中聊天分支、人设或外部世界书。\n\n角色内嵌世界书随角色处理，Shujuku 随聊天分支处理。开始扫描前请核对各类数量。', target: deepCleanFinalSelectionTourTarget },
    { title: '深度清理规则集', body: '运行设置只用于本次清理，不会修改日常净化配置。深度清理使用所选规则集已保存的规则和提示词。切换规则集会保留本次选择的档位和 AI 生成参数。\n\n选择「程序 + AI」后，单次 AI 请求规模默认为「稳定」。选「跟随 AI 配置」时，目标数上限取自「AI → 请求设置 → 单次条目」。', target: deepCleanPresetTourTarget },
    { title: '处理模式与应用方式', body: '「仅程序」只执行程序规则。\n\n在仅程序模式下：\n\n「直接应用」会在扫描确认后处理并按批保存结果；\n\n「批改后应用」会先生成审查结果，再由审查界面确认最终内容。\n\n「程序 + AI」会在程序处理后继续执行 AI 改写，并进入审查流程。\n\n「聊天消息改写范围」默认选「仅正文标签内」。没有固定正文标签时，可选「整条消息」，标签外的内容也可能作为上下文发给 AI。', target: deepCleanOptionsTourTarget },
    { title: '扫描', body: '点击「开始深度清理」后，AI八股智能替换 会冻结当前资源选择并扫描受影响内容。\n\n扫描阶段不会写入角色、聊天、User 设定、世界书或 Shujuku。\n\n扫描结果会显示命中数量和受影响范围。若有消息缺少正文标签，可点「返回调整范围」，保留资源选择并重新扫描。\n\n「仅程序 + 直接应用」在扫描结果确认后进入处理，并从处理阶段开始按批保存。\n\n需要审查的模式会在处理后进入审查界面。', target: '#blai-deep-clean-scan' },
    { title: '审查界面', body: '需要审查的处理模式会进入这个界面。\n\n「对照」在完整正文上下文中显示差异。原文和净化后片段可以切换选择；当前采用的片段以及未变化正文都可以直接编辑。\n\n「原版 / 净化后 / 最终」分别显示冻结原文、初始处理结果和当前最终全文。\n\n「上一个 / 下一个」切换当前批中的内容项，「下一批」显示后续处理状态。\n\n「正式应用本批修改」将当前批的最终结果写回对应资源。', preview: 'review', centered: true, finish: '完成深度清理导览' },
];

function previewHtml(kind) {
    if (kind !== 'review') return '';
    return `<div class="blai-tour-preview blai-tour-review-preview"><p class="blai-tour-preview-label">教学示例 · 不会读取或修改你的内容</p><div class="blai-tour-review-surface"><div class="blai-tour-review-main"><section class="blai-tour-review-area"><header class="blai-tour-review-head"><div><p>当前审核</p><strong>教学内容项 · 角色卡</strong></div><nav class="blai-tour-review-tabs" aria-label="教学示例审核视图"><span class="is-active">对照</span><span>原版</span><span>净化后</span><span>最终</span></nav></header><div class="blai-tour-review-document">她看向门口<del class="is-old">，停顿了一下</del><ins class="is-new">，随后移开视线</ins>。</div></section><aside class="blai-tour-review-lookahead"><strong>下一批</strong><span>正在准备……</span></aside></div><nav class="blai-tour-review-navigation"><span>上一个</span><strong>当前项 3 / 18</strong><span>下一个</span></nav><footer class="blai-tour-review-apply"><span>当前批 · <strong>18 个内容项</strong></span><b>正式应用本批修改</b></footer></div></div>`;
}

function cardHtml(step, index, total) {
    const description = step.body.split('\n').map((line) => line ? `<p>${escapeHtml(line)}</p>` : '').join('');
    return `<section class="blai-tour-card blai-modal-card ${step.centered || step.preview ? 'blai-tour-centered' : ''}" role="dialog" aria-modal="true" aria-labelledby="blai-tour-title"><div class="blai-tour-card-head"><span>步骤 ${index + 1} / ${total}</span>${step.badge ? `<b>${escapeHtml(step.badge)}</b>` : ''}</div><h2 id="blai-tour-title">${escapeHtml(step.title)}</h2><div class="blai-tour-copy">${description}</div>${step.extra || ''}${step.preview ? previewHtml(step.preview) : ''}<div class="blai-tour-actions"><button type="button" data-tour-action="previous" ${index === 0 ? 'disabled' : ''}>上一步</button>${step.finish ? `<button type="button" class="blai-tour-primary" data-tour-action="finish">${escapeHtml(step.finish)}</button>` : `<button type="button" class="blai-tour-primary" data-tour-action="next">下一步</button>`}<button type="button" data-tour-action="skip" aria-label="跳过并关闭导览">跳过</button></div></section>`;
}

function welcomeHtml(kind) {
    const deepClean = kind === 'deep-clean';
    return `<section class="blai-tour-card blai-modal-card blai-tour-centered" role="dialog" aria-modal="true" aria-labelledby="blai-tour-welcome-title"><p class="blai-tour-kicker">${deepClean ? '深度清理导览' : 'AI八股智能替换 导览'}</p><h2 id="blai-tour-welcome-title">第一次使用 ${deepClean ? '深度清理' : 'AI八股智能替换'}？</h2><div class="blai-tour-copy"><p>${deepClean ? '深度清理用于批量处理已有内容，包含程序处理、AI 改写和人工审查等处理路径。' : '导览说明 AI八股智能替换 的主要界面区域与相关设置。'}</p>${deepClean ? '<p>导览覆盖扫描和审查界面，不会运行深度清理或修改内容。</p>' : ''}</div><div class="blai-tour-actions"><button type="button" class="blai-tour-primary" data-tour-action="start">开始导览</button><button type="button" data-tour-action="direct">直接使用</button></div></section>`;
}

function removeLayer() {
    document.getElementById('blai-tour-layer')?.remove();
}

function restoreTourPresentation(tour) {
    if (tour.kind === 'main' && tour.manual && tour.previousPage) showResponsivePage(tour.previousPage);
    if (tour.kind === 'deep-clean' && tour.controlsWasOpen !== undefined) {
        const controls = document.getElementById('blai-deep-clean-controls');
        if (controls) controls.open = tour.controlsWasOpen;
    }
}

export function closeGuidedTour({ restore = true } = {}) {
    const tour = activeTour;
    activeTour = null;
    window.removeEventListener('resize', onTourResize);
    document.removeEventListener('keydown', onTourKeydown, true);
    removeLayer();
    if (!tour) return;
    if (restore) restoreTourPresentation(tour);
    if (tour.launcher?.isConnected) tour.launcher.focus();
}

function onTourResize() {
    try {
        positionActiveTour();
    } catch (error) {
        tourError(`${activeTour?.kind === 'deep-clean' ? '深度清理' : 'AI八股智能替换'} 导览无法继续`, error);
    }
}

function activeMainTourTarget(step) {
    const target = requiredTarget(step);
    if (activeTour?.kind !== 'main' || !step.page) return target;
    const activePage = document.querySelector('#blai-purifier-popup .page-panel.active');
    const persistentSurface = target.closest('#blai-purifier-popup .bottom-nav, #blai-purifier-popup .blai-global-header, #blai-purifier-popup .rail');
    if (target.closest('#blai-purifier-popup .page-panel') !== activePage && !persistentSurface) {
        throw new Error(`「${step.title}」未定位到当前页面中的目标。`);
    }
    return target;
}

function phoneTourScrollOwner(target) {
    if (activeTour?.kind === 'main') {
        const activePage = document.querySelector('#blai-purifier-popup .page-panel.active');
        return target.closest('#blai-purifier-popup .page-panel') === activePage ? activePage : null;
    }
    if (activeTour?.kind === 'deep-clean') {
        return target.closest('#blai-deep-clean-workspace .blai-deep-clean-side');
    }
    return null;
}

function scrollPhoneTourTargetIntoView(target, card) {
    const scrollOwner = phoneTourScrollOwner(target);
    if (!scrollOwner) return;
    const targetRect = target.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const ownerRect = scrollOwner.getBoundingClientRect();
    const padding = 12;
    let visibleTop = ownerRect.top + padding;
    let visibleBottom = Math.min(ownerRect.bottom - padding, cardRect.top - padding);
    if (visibleBottom <= visibleTop) {
        visibleTop = Math.max(ownerRect.top + padding, cardRect.bottom + padding);
        visibleBottom = ownerRect.bottom - padding;
    }
    if (visibleBottom <= visibleTop) return;
    const visibleHeight = visibleBottom - visibleTop;
    const delta = targetRect.height > visibleHeight
        ? (targetRect.bottom <= visibleTop || targetRect.top >= visibleBottom
            ? targetRect.top - visibleTop
            : 0)
        : (targetRect.top < visibleTop
            ? targetRect.top - visibleTop
            : (targetRect.bottom > visibleBottom ? targetRect.bottom - visibleBottom : 0));
    if (delta) scrollOwner.scrollTop += delta;
}

function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), maximum);
}

function popoverCandidate(side, exclusion, popover, viewport, margin) {
    const horizontal = side === 'right' || side === 'left';
    const primarySpace = side === 'bottom'
        ? viewport.height - margin - exclusion.bottom
        : side === 'top'
            ? exclusion.top - margin
            : side === 'right'
                ? viewport.width - margin - exclusion.right
                : exclusion.left - margin;
    const crossSpace = horizontal ? viewport.height - margin * 2 : viewport.width - margin * 2;
    const primarySize = horizontal ? popover.width : popover.height;
    const crossSize = horizontal ? popover.height : popover.width;
    const left = horizontal
        ? (side === 'right' ? exclusion.right : exclusion.left - popover.width)
        : clamp(exclusion.left + (exclusion.width - popover.width) / 2, margin, viewport.width - margin - popover.width);
    const top = horizontal
        ? clamp(exclusion.top + (exclusion.height - popover.height) / 2, margin, viewport.height - margin - popover.height)
        : (side === 'bottom' ? exclusion.bottom : exclusion.top - popover.height);
    return {
        side,
        left,
        top,
        primarySpace,
        fits: primarySpace >= primarySize && crossSpace >= crossSize,
    };
}

export function calculateTourPopoverPlacement(targetRect, popoverRect, viewport, { targetGap = 12, viewportMargin = 12 } = {}) {
    const exclusion = {
        left: targetRect.left - targetGap,
        top: targetRect.top - targetGap,
        right: targetRect.right + targetGap,
        bottom: targetRect.bottom + targetGap,
        width: targetRect.width + targetGap * 2,
        height: targetRect.height + targetGap * 2,
    };
    const popover = { width: popoverRect.width, height: popoverRect.height };
    const candidates = ['bottom', 'top', 'right', 'left']
        .map((side) => popoverCandidate(side, exclusion, popover, viewport, viewportMargin));
    const placement = candidates.find((candidate) => candidate.fits);
    if (placement) return { ...placement, constrained: false };
    const fallback = candidates.reduce((best, candidate) => candidate.primarySpace > best.primarySpace ? candidate : best);
    return {
        ...fallback,
        constrained: true,
        maxWidth: Math.max(0, (fallback.side === 'right' || fallback.side === 'left') ? fallback.primarySpace : viewport.width - viewportMargin * 2),
        maxHeight: Math.max(0, (fallback.side === 'bottom' || fallback.side === 'top') ? fallback.primarySpace : viewport.height - viewportMargin * 2),
    };
}

function positionTourPopover(card, targetRect) {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    card.style.setProperty('--blai-tour-popover-max-width', `${Math.max(0, viewport.width - 24)}px`);
    card.style.setProperty('--blai-tour-popover-max-height', `${Math.max(0, viewport.height - 24)}px`);
    let placement = calculateTourPopoverPlacement(targetRect, card.getBoundingClientRect(), viewport);
    if (placement.constrained) {
        card.style.setProperty('--blai-tour-popover-max-width', `${placement.maxWidth}px`);
        card.style.setProperty('--blai-tour-popover-max-height', `${placement.maxHeight}px`);
        placement = popoverCandidate(
            placement.side,
            {
                left: targetRect.left - 12,
                top: targetRect.top - 12,
                right: targetRect.right + 12,
                bottom: targetRect.bottom + 12,
                width: targetRect.width + 24,
                height: targetRect.height + 24,
            },
            card.getBoundingClientRect(),
            viewport,
            12,
        );
    }
    card.style.left = `${placement.left}px`;
    card.style.top = `${placement.top}px`;
}

function positionActiveTour() {
    if (!activeTour || activeTour.phase !== 'tour') return;
    const layer = document.getElementById('blai-tour-layer');
    const card = layer?.querySelector('.blai-tour-card');
    const step = activeTour.steps[activeTour.index];
    if (!layer || !card) return;
    const target = step.previewTarget ? requiredTarget(step) : (!step.centered && !step.preview ? activeMainTourTarget(step) : null);
    if (!target) return;
    if (isPhone()) scrollPhoneTourTargetIntoView(target, card);
    const rect = target.getBoundingClientRect();
    const pad = 8;
    const spotlight = layer.querySelector('.blai-tour-spotlight');
    spotlight.style.left = `${Math.max(0, rect.left - pad)}px`;
    spotlight.style.top = `${Math.max(0, rect.top - pad)}px`;
    spotlight.style.width = `${Math.min(window.innerWidth, rect.width + pad * 2)}px`;
    spotlight.style.height = `${Math.min(window.innerHeight, rect.height + pad * 2)}px`;
    positionTourPopover(card, rect);
}

function renderActiveTourStep() {
    const { steps, index } = activeTour;
    const step = steps[index];
    if (step.page) showResponsivePage(step.page);
    if (activeTour.kind === 'deep-clean' && !step.preview) {
        const controls = document.getElementById('blai-deep-clean-controls');
        if (controls && !controls.open) controls.open = true;
    }
    const layer = document.getElementById('blai-tour-layer');
    layer.innerHTML = '<div class="blai-tour-spotlight" aria-hidden="true"></div>' + cardHtml(step, index, steps.length);
    const target = step.previewTarget ? requiredTarget(step) : (!step.centered && !step.preview ? activeMainTourTarget(step) : null);
    layer.classList.toggle('blai-tour-has-spotlight', Boolean(target));
    if (target && !isPhone()) target.scrollIntoView({ block: 'center', inline: 'nearest' });
    positionActiveTour();
    layer.querySelector('[data-tour-action="next"], [data-tour-action="finish"], [data-tour-action="previous"]:not(:disabled)')?.focus();
    return target;
}

function startTour(kind, launcher, firstUse) {
    removeLayer();
    const steps = kind === 'main' ? mainSteps : deepCleanSteps;
    activeTour = {
        kind,
        steps,
        index: 0,
        phase: 'tour',
        launcher,
        firstUse,
        manual: !firstUse,
        previousPage: kind === 'main' ? currentMainPage() : '',
        controlsWasOpen: kind === 'deep-clean' ? document.getElementById('blai-deep-clean-controls')?.open : undefined,
    };
    const layer = createThemedTourLayer();
    layer.addEventListener('click', onTourClick);
    window.addEventListener('resize', onTourResize);
    document.addEventListener('keydown', onTourKeydown, true);
    renderActiveTourStep();
}

function finishOrSkip() {
    if (activeTour?.firstUse) markGuidedTourSeen(activeTour.kind);
    closeGuidedTour();
}

function onTourKeydown(event) {
    if (event.key !== 'Escape' && event.key !== 'Tab') return;
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        if (event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (!event.repeat) finishOrSkip();
        return;
    }
    const layer = document.getElementById('blai-tour-layer');
    const focusable = Array.from(layer?.querySelectorAll('button:not(:disabled), [contenteditable="true"]') || []);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !layer.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
    }
}

function onTourClick(event) {
    const action = event.target.closest('[data-tour-action]')?.getAttribute('data-tour-action');
    try {
        if (action === 'previous' && activeTour.index > 0) { activeTour.index -= 1; renderActiveTourStep(); return; }
        if (action === 'next') { activeTour.index += 1; renderActiveTourStep(); return; }
        if (action === 'start') { startTour(activeTour.kind, activeTour.launcher, true); return; }
    } catch (error) {
        tourError(`${activeTour?.kind === 'deep-clean' ? '深度清理' : 'AI八股智能替换'} 导览无法继续`, error);
        return;
    }
    if (action === 'finish' || action === 'skip') { finishOrSkip(); return; }
    if (action === 'direct') { if (activeTour?.firstUse) markGuidedTourSeen(activeTour.kind); closeGuidedTour(); return; }
}

function showWelcome(kind, launcher) {
    closeGuidedTour({ restore: false });
    activeTour = { kind, phase: 'welcome', launcher, firstUse: true };
    const layer = createThemedTourLayer();
    layer.innerHTML = welcomeHtml(kind);
    layer.addEventListener('click', onTourClick);
    document.addEventListener('keydown', onTourKeydown, true);
    layer.querySelector('[data-tour-action="start"]')?.focus();
}

function offerFirstUse(kind) {
    try {
        if (guidedTourSeen(kind) === true || activeTour) return;
        showWelcome(kind, kind === 'main' ? document.getElementById('blai-tour-help') : document.getElementById('blai-deep-clean-tour-help'));
    } catch (error) {
        tourError(`${kind === 'main' ? 'AI八股智能替换' : '深度清理'} 首次导览无法显示`, error);
    }
}

export function offerMainTourFirstUse() {
    offerFirstUse('main');
}

export function offerDeepCleanTourFirstUse() {
    offerFirstUse('deep-clean');
}

export function bindTourEvents() {
    $(document).off('click', '#blai-tour-help').on('click', '#blai-tour-help', function() {
        try { startTour('main', this, false); } catch (error) { tourError('AI八股智能替换 界面导览无法开始', error); }
    });
    $(document).off('click', '#blai-deep-clean-tour-help').on('click', '#blai-deep-clean-tour-help', function() {
        try { startTour('deep-clean', this, false); } catch (error) { tourError('深度清理导览无法开始', error); }
    });
}
