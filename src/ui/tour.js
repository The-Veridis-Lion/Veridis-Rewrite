import { pageTitles, showResponsivePage } from './shell.js';
import { mainSteps, deepCleanSteps } from './tourContent.js';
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
    const previousPage = activeTour?.previousPage;
    closeGuidedTour({ restore: false });
    if (previousPage) showResponsivePage(previousPage);
    let layer;
    try {
        layer = createThemedTourLayer();
    } catch (themeError) {
        throw new Error(`${operation}，且无法显示错误信息：${themeError.message}`);
    }
    activeTour = { phase: 'error', launcher };
    layer.innerHTML = `<section class="blai-tour-card blai-modal-card blai-tour-centered" role="alertdialog" aria-modal="true" aria-labelledby="blai-tour-error-title"><p class="blai-tour-kicker">导览无法继续</p><h2 id="blai-tour-error-title">${escapeHtml(operation)}</h2><p>${escapeHtml(error instanceof Error ? error.message : error)}</p><div class="blai-tour-actions"><button type="button" data-tour-action="close-error">关闭</button></div></section>`;
    layer.querySelector('button')?.focus();
    layer.addEventListener('click', (event) => {
        if (event.target.closest('[data-tour-action="close-error"]')) closeGuidedTour({ restore: false });
    });
    document.addEventListener('keydown', onTourKeydown, true);
}

function requiredTarget(step) {
    const target = step.target === 'navigation' ? activeNavigationTarget() : document.querySelector(step.target);
    if (!target) throw new Error(`无法定位「${step.title}」所需的界面目标。`);
    return step.group ? target.closest(step.group) || target : target;
}

const routes = ['overview', 'ai', 'clean', 'tools'];
const icons = ['list-check', 'microchip', 'filter', 'sliders'];

function rowList(rows, navigation = false) {
    return '<dl class="blai-tour-rows">' + rows.map(([label, value], i) => {
        const icon = navigation ? `<i aria-hidden="true" class="fas fa-${icons[i]}"></i>` : '';
        return `<div><dt>${icon}${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
    }).join('') + '</dl>';
}

const reviewExamples = {
    review: ['对照编辑', '她<del>缓缓地</del><ins>轻轻</ins>推开了门。', '划线部分不保留。此示例另有一处手动修改'],
    original: ['原始内容', '她缓缓地推开了门。', '仅查看原文，切换到这里不会恢复原文'],
    cleaned: ['改写结果', '她推开了门。', '插件生成的结果，尚未加入手动修改'],
    final: ['保存预览', '她轻轻推开了门。', '此处包含手动补上的「轻轻」'],
};

function reviewPreview(selected = 'review') {
    const buttons = Object.entries(reviewExamples).map(([id, [label]]) =>
        `<button type="button" data-tour-action="demo-${id}" aria-pressed="${id === selected}">${label}</button>`).join('');
    const [, line, hint] = reviewExamples[selected];
    return `<div class="blai-tour-preview">
        <p class="blai-tour-preview-label">教学示例 · 可切换视图，不会保存</p>
        <div class="blai-tour-review-tabs" role="group" aria-label="教学示例审核视图">${buttons}</div>
        <div aria-live="polite"><p class="blai-tour-line">${line}</p><small>${hint}</small></div>
    </div>`;
}

function cardHtml(step, index, total) {
    const last = index + 1 === total;
    const description = [step.body, step.hint?.()].filter(Boolean).join('\n').split('\n')
        .map(line => line ? `<p>${escapeHtml(line)}</p>` : '').join('');
    const finish = activeTour.kind === 'deep-clean' ? '完成深度清理导览' : '完成导览';
    const canJump = last && activeTour.kind === 'main' && !step.page;
    return `<section class="blai-tour-card blai-modal-card ${step.target ? '' : 'blai-tour-centered'}" role="dialog" aria-modal="true" aria-labelledby="blai-tour-title">
        <div class="blai-tour-card-head"><span>步骤 ${index + 1} / ${total}</span><b>${pageTitles[step.page] || (activeTour.kind === 'deep-clean' ? '深度清理' : '使用导览')}</b></div>
        <h2 id="blai-tour-title">${escapeHtml(step.title)}</h2>
        <div class="blai-tour-copy">
            ${step.rows ? rowList(step.rows, step.target === 'navigation') : ''}
            ${description}
            ${step.risk ? `<p class="blai-tour-risk"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i> ${escapeHtml(step.risk)}</p>` : ''}
            ${step.example ? `<div class="blai-tour-preview"><p class="blai-tour-preview-label">教学示例 · 仅供参考</p>${rowList(step.example)}</div>` : ''}
            ${step.review ? reviewPreview() : ''}
        </div>
        <div class="blai-tour-actions">
            ${index ? '<button type="button" data-tour-action="previous">上一步</button>' : ''}
            ${canJump ? '<button type="button" data-tour-action="go-ai">前往 AI 配置</button>' : ''}
            ${last ? `<button type="button" class="blai-tour-primary" data-tour-action="finish">${finish}</button>`
        : '<button type="button" class="blai-tour-primary" data-tour-action="next">下一步</button><button type="button" data-tour-action="skip" aria-label="跳过并关闭导览">跳过</button>'}
        </div>
    </section>`;
}

function welcomeHtml(kind) {
    const deep = kind === 'deep-clean';
    const body = deep ? '批量改写已有内容。导览只展示示例，不会启动扫描或保存修改。使用前请先备份'
        : '处理重复用词、常见套话和不自然的表达。首次安装已启用默认规则集，无需配置 AI 即可使用程序替换';
    return `<section class="blai-tour-card blai-modal-card blai-tour-centered" role="dialog" aria-modal="true" aria-labelledby="blai-tour-welcome-title">
        <h2 id="blai-tour-welcome-title">${deep ? '深度清理导览' : '欢迎使用 AI八股智能替换'}</h2>
        <div class="blai-tour-copy"><p>${body}</p></div>
        <div class="blai-tour-actions"><button type="button" class="blai-tour-primary" data-tour-action="start">开始导览</button><button type="button" data-tour-action="direct">直接使用</button></div>
    </section>`;
}

function showTourMenu(launcher) {
    closeGuidedTour({ restore: false });
    activeTour = { kind: 'main', phase: 'menu', launcher };
    const layer = createThemedTourLayer();
    const buttons = routes.map((route, i) => `<button type="button" data-tour-action="${route}"><i class="fas fa-${icons[i]}" aria-hidden="true"></i> ${pageTitles[route]}</button>`).join('');
    layer.innerHTML = `<section class="blai-tour-card blai-modal-card blai-tour-centered" role="dialog" aria-modal="true" aria-labelledby="blai-tour-menu-title">
        <h2 id="blai-tour-menu-title">选择导览</h2>
        <div class="blai-tour-copy blai-tour-menu"><button class="blai-tour-primary" type="button" data-tour-action="all">完整导览</button>${buttons}</div>
        <div class="blai-tour-actions"><button type="button" data-tour-action="skip">关闭</button></div>
    </section>`;
    layer.addEventListener('click', onTourClick);
    document.addEventListener('keydown', onTourKeydown, true);
    layer.querySelector('button')?.focus();
}

function removeLayer() {
    document.getElementById('blai-tour-layer')?.remove();
}

export function closeGuidedTour({ restore = true } = {}) {
    const tour = activeTour;
    activeTour = null;
    window.removeEventListener('resize', onTourResize);
    document.removeEventListener('keydown', onTourKeydown, true);
    removeLayer();
    if (!tour) return;
    if (restore && tour.kind === 'main' && tour.manual && tour.previousPage) showResponsivePage(tour.previousPage);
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
    if (target.closest('#blai-purifier-popup .page-panel') !== activePage) {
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
        return target.closest('#blai-deep-clean-workspace .blai-deep-clean-selection-body');
    }
    return null;
}

function targetBounds(target, step) {
    const rect = target.getBoundingClientRect();
    // The master switch and automatic trigger are adjacent rows, outside the warning area.
    const end = step.through && document.getElementById(step.through)?.closest('.blai-ai-setting-row');
    if (!end) return rect;
    const bottom = end.getBoundingClientRect().bottom;
    return { left: rect.left, right: rect.right, top: rect.top, bottom, width: rect.width, height: bottom - rect.top };
}

function scrollPhoneTourTargetIntoView(target, step) {
    const owner = phoneTourScrollOwner(target);
    if (!owner) return;
    const rect = targetBounds(target, step);
    const bounds = owner.getBoundingClientRect();
    // Align to the nearer edge before measuring the card. Its old position may belong to a different step.
    const top = bounds.top + 10;
    const bottom = bounds.bottom - 10;
    const alignTop = rect.top + rect.bottom < top + bottom;
    owner.scrollTop += alignTop ? rect.top - top : rect.bottom - bottom;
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
    // A narrow horizontal gutter cannot fit the controls. Prefer a scrollable card above or below.
    const usable = candidates.filter(({ side, primarySpace }) =>
        side === 'top' || side === 'bottom' || primarySpace >= Math.min(260, popover.width));
    const fallback = usable.reduce((best, candidate) => candidate.primarySpace > best.primarySpace ? candidate : best);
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
    if (!step.target) return;
    const target = activeMainTourTarget(step);
    if (isPhone()) scrollPhoneTourTargetIntoView(target, step);
    else target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const rect = targetBounds(target, step);
    const pad = 8;
    const spotlight = layer.querySelector('.blai-tour-spotlight');
    const left = Math.max(0, rect.left - pad);
    const top = Math.max(0, rect.top - pad);
    spotlight.style.left = `${left}px`;
    spotlight.style.top = `${top}px`;
    spotlight.style.width = `${Math.max(0, Math.min(window.innerWidth, rect.right + pad) - left)}px`;
    spotlight.style.height = `${Math.max(0, Math.min(window.innerHeight, rect.bottom + pad) - top)}px`;
    positionTourPopover(card, rect);
}

function renderActiveTourStep() {
    const { steps, index } = activeTour;
    const step = steps[index];
    if (step.page) showResponsivePage(step.page);
    const layer = document.getElementById('blai-tour-layer');
    layer.innerHTML = '<div class="blai-tour-spotlight" aria-hidden="true"></div>' + cardHtml(step, index, steps.length);
    layer.classList.toggle('blai-tour-has-spotlight', Boolean(step.target));
    positionActiveTour();
    layer.querySelector('.blai-tour-primary')?.focus({ preventScroll: true });
}

function startTour(kind, launcher, firstUse, route = 'all') {
    closeGuidedTour({ restore: false });
    const steps = kind === 'deep-clean' ? deepCleanSteps
        : route === 'all' ? mainSteps : mainSteps.filter(step => step.page === route);
    activeTour = {
        kind,
        steps,
        index: 0,
        phase: 'tour',
        launcher,
        firstUse,
        manual: !firstUse,
        previousPage: kind === 'main' ? currentMainPage() : '',
    };
    const layer = createThemedTourLayer();
    layer.addEventListener('click', onTourClick);
    window.addEventListener('resize', onTourResize);
    document.addEventListener('keydown', onTourKeydown, true);
    renderActiveTourStep();
}

function finishOrSkip() {
    if (activeTour?.firstUse) {
        markGuidedTourSeen(activeTour.kind);
        if (activeTour.kind === 'main') showResponsivePage('overview');
    }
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
        if (activeTour.phase === 'menu' && (action === 'all' || routes.includes(action))) {
            startTour('main', activeTour.launcher, false, action);
            return;
        }
        if (action?.startsWith('demo-') && activeTour.steps?.[activeTour.index]?.review) {
            const selected = action.slice(5);
            if (!Object.hasOwn(reviewExamples, selected)) return;
            const layer = document.getElementById('blai-tour-layer');
            const preview = layer.querySelector('.blai-tour-preview');
            preview.outerHTML = reviewPreview(selected);
            layer.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
            return;
        }
        if (action === 'go-ai') {
            finishOrSkip();
            showResponsivePage('ai');
            return;
        }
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
        try { showTourMenu(this); } catch (error) { tourError('AI八股智能替换 界面导览无法开始', error); }
    });
    $(document).off('click', '#blai-deep-clean-tour-help').on('click', '#blai-deep-clean-tour-help', function() {
        try { startTour('deep-clean', this, false); } catch (error) { tourError('深度清理导览无法开始', error); }
    });
}
