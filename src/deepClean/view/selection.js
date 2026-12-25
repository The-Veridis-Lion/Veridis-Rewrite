/** view 的分块：selection。实现按依赖拓扑拆分，对外接口从同名 barrel 导出。 */
import { deepCleanRuntimeState } from '../state.js';

export function deepCleanSafeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function deepCleanSearchValue(name) {
    return String($(`[data-deep-clean-search="${name}"]`).val() || '');
}

function deepCleanMatchesSearch(item, query) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return true;
    return String(item.displayLabel || '').toLocaleLowerCase().includes(normalizedQuery)
        || String(item.characterKey || item.personaKey || item.worldBookKey || item.chatId || '')
            .toLocaleLowerCase()
            .includes(normalizedQuery);
}

function renderDeepCleanChoice({ value, checked, title, detail, kind, source }) {
    const encodedValue = encodeURIComponent(value);
    return `
        <label class="blai-deep-clean-choice">
            <input type="checkbox" data-deep-clean-${source}="${kind}" data-deep-clean-value="${encodedValue}" ${checked ? 'checked' : ''}>
            <span class="blai-deep-clean-choice-copy">
                <span class="blai-deep-clean-choice-title">${deepCleanSafeHtml(title)}</span>
                ${detail ? `<span class="blai-deep-clean-choice-meta">${deepCleanSafeHtml(detail)}</span>` : ''}
            </span>
        </label>
    `;
}

// 面板渲染配置按面板 id 记住：输入搜索词时只重建列表，不换输入框节点，
// 否则手机端聚焦元素被销毁，软键盘会跟着收起。
const resourcePanelConfigs = new Map();
const selectionKeysByKind = (selection, kind) => (kind === 'chat' ? selection.chatKeys : selection.worldBookKeys);

function renderDeepCleanResourceListHtml({ kind, items, selectionKeys, keyName, detailFor, query = '' }) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const visibleItems = normalizedQuery ? items.filter((item) => deepCleanMatchesSearch(item, normalizedQuery)) : items;
    // 保持清单原顺序：勾选只切换 checked，不把已选项挪到前面。
    return visibleItems.length
        ? visibleItems.map((item) => renderDeepCleanChoice({
            value: item[keyName],
            checked: selectionKeys.includes(item[keyName]),
            title: item.displayLabel,
            detail: detailFor(item),
            kind,
            source: 'resource',
        })).join('')
        : '<p class="blai-deep-clean-empty">没有匹配的资源。</p>';
}

/** 只刷新资源列表与计数；搜索框节点保持不动，手机端软键盘不会被打断。 */
export function refreshDeepCleanResourceLists(selection) {
    if (!selection) return;
    document.querySelectorAll('#blai-deep-clean-content .blai-deep-clean-resource-panel').forEach((panel) => {
        const config = resourcePanelConfigs.get(panel.id);
        if (!config) return;
        const selectionKeys = selectionKeysByKind(selection, config.kind) || [];
        const query = config.showSearch ? deepCleanSearchValue(config.searchName) : '';
        const list = panel.querySelector('.blai-deep-clean-resource-list');
        if (list) list.innerHTML = renderDeepCleanResourceListHtml({ ...config, selectionKeys, query });
        const summary = panel.querySelector('.blai-deep-clean-resource-summary');
        if (summary) summary.innerHTML = `已选择 <strong>${selectionKeys.length}</strong> 项 · 共 ${config.items.length} 项`;
    });
    const chatKeys = selection.chatKeys || [];
    const worldBookKeys = selection.worldBookKeys || [];
    const totalSelected = chatKeys.length + worldBookKeys.length;
    const inventory = selection.inventory;
    const scopeCharacterKey = String(selection.scopeCharacterKey || '');
    const scopeCharacter = inventory?.characters?.find((character) => character.characterKey === scopeCharacterKey);
    const scopeBlocked = inventory?.current?.groupChat === true || !scopeCharacter;
    const resourceHeader = document.querySelector('#blai-deep-clean-content .blai-deep-clean-resource-header p');
    if (resourceHeader) resourceHeader.innerHTML = `共选择 <strong>${totalSelected}</strong> 项 · 只处理当前角色卡的世界书与聊天记录`;
    const scanButton = document.getElementById('blai-deep-clean-scan');
    if (scanButton) scanButton.disabled = scopeBlocked || totalSelected === 0;
}

export function renderDeepCleanResourcePanel({ kind, title, items, selectionKeys, keyName, searchName, detailFor, showSearch = true }) {
    // 世界书每个角色只有一份，不需要搜索和批量选择；聊天记录有多份，保留搜索。
    resourcePanelConfigs.set(`blai-deep-clean-${kind}-panel`, { kind, title, items, keyName, searchName, detailFor, showSearch });
    const query = showSearch ? deepCleanSearchValue(searchName) : '';
    const searchField = showSearch ? `
                <div class="blai-deep-clean-search-field">
                    <i class="blai-ico blai-ico-search" aria-hidden="true"></i>
                    <input id="blai-deep-clean-${kind}-search" class="blai-deep-clean-input" type="search" data-deep-clean-search="${searchName}" value="${deepCleanSafeHtml(query)}" placeholder="搜索${title}" aria-label="搜索${title}">
                    <button type="button" class="blai-deep-clean-search-clear" data-deep-clean-search-clear="${searchName}" title="清除搜索" aria-label="清除搜索"><i class="blai-ico blai-ico-circle-x" aria-hidden="true"></i></button>
                </div>` : '';
    return `
        <section id="blai-deep-clean-${kind}-panel" class="blai-deep-clean-resource-panel" aria-label="${title}">
            <header class="blai-deep-clean-resource-toolbar">
                <h4 class="blai-deep-clean-resource-title">${deepCleanSafeHtml(title)}</h4>
                <span class="blai-deep-clean-resource-summary">已选择 <strong>${selectionKeys.length}</strong> 项 · 共 ${items.length} 项</span>
            </header>
            ${searchField}
            <div class="blai-deep-clean-resource-list" aria-label="${title}最终选择">
                ${renderDeepCleanResourceListHtml({ kind, items, selectionKeys, keyName, detailFor, query })}
            </div>
        </section>
    `;
}
/** 工作区右上角统一叉号：纯图标按钮，文字只留在无障碍名称里。 */
export function deepCleanHeaderCloseAction() {
    return '<button id="blai-deep-clean-close" class="blai-deep-clean-header-icon" type="button" aria-label="关闭" title="关闭"><i class="blai-ico blai-ico-x" aria-hidden="true"></i></button>';
}

/** 三个处理阶段共用的「停止处理」按钮。 */
export function renderDeepCleanStopButton() {
    return '<button id="blai-deep-clean-stop" class="blai-deep-clean-secondary-action" type="button">停止处理</button>';
}

export function deepCleanHeaderStopAction() {
    return '<button id="blai-deep-clean-stop" class="blai-deep-clean-header-icon" type="button" aria-label="停止" title="停止"><i class="blai-ico blai-ico-x" aria-hidden="true"></i></button>';
}

/** 顶栏常驻注释入口，所有阶段都保留，指向模板里的统一说明气泡。 */
export function deepCleanHeaderHelpAction() {
    return '<button type="button" id="blai-deep-clean-info" class="blai-info-trigger" data-blai-info-trigger="blai-deep-clean-info-panel" aria-label="查看深度清理说明" aria-controls="blai-deep-clean-info-panel" aria-expanded="false" title="查看深度清理说明"><i class="blai-ico blai-ico-circle-help" aria-hidden="true"></i></button>';
}

export function setDeepCleanWorkspaceHeader(title, description, actionHtml = '', backHtml = '') {
    $('#blai-deep-clean-title').text(title).prop('hidden', !title);
    $('#blai-deep-clean-description').text(description).prop('hidden', !description);
    $('#blai-deep-clean-header-back').html(backHtml);
    $('#blai-deep-clean-header-actions').html(`${deepCleanHeaderHelpAction()}${actionHtml}`);
    // 底栏默认收起，只有扫描结果等明确需要的阶段才显示；不跟随内容滚动。
    $('#blai-deep-clean-footer').prop('hidden', true).empty();
    // 停止态等无标题页面不留一条 58px 的空白顶栏，避免正文被顶到角落。
    $('#blai-deep-clean-workspace > .blai-deep-clean-header').prop('hidden', !title && !description && !actionHtml && !backHtml);
}

/** 顶栏标题左侧的无边框返回箭头；选择器沿用底栏按钮，不新增事件分支。 */
export function deepCleanHeaderBackAction(attrs, label) {
    return `<button ${attrs} class="blai-deep-clean-header-icon" type="button" aria-label="${label}" title="${label}"><i class="blai-ico blai-ico-chevron-left" aria-hidden="true"></i></button>`;
}

export function openDeepCleanInitialSelection(options = {}) {
    $('#blai-deep-clean-backdrop').addClass('blai-is-open').attr('aria-hidden', 'false');
    $('#blai-deep-clean-workspace').addClass('blai-is-open').attr('aria-hidden', 'false');
    if (options.preserveContent === true) return;
    setDeepCleanWorkspaceHeader('深度清理', '');
    $('#blai-deep-clean-content').html(`
        <section class="blai-deep-clean-state blai-deep-clean-loading-state" aria-label="正在读取可选资源">
            <i class="blai-ico blai-ico-loader-circle blai-ico-spin" aria-hidden="true"></i>
            <h3>正在读取可选资源</h3>
            <p>如果长时间没有响应，可以先关闭后重试。</p>
            <button id="blai-deep-clean-close" type="button">关闭</button>
        </section>
    `);
}

export function closeDeepCleanInitialSelection() {
    $('#blai-deep-clean-backdrop').removeClass('blai-is-open').attr('aria-hidden', 'true');
    $('#blai-deep-clean-workspace').removeClass('blai-is-open').attr('aria-hidden', 'true');
    // 关闭后再次进入必须重新读取资源；旧的冻结快照/预览缓存会让下一屏停在陈旧状态。
    const phase = deepCleanRuntimeState.deepCleanPhase;
    if (phase === 'initial-selection' || phase === 'scan-result' || phase === 'stopped' || phase === 'complete' || phase === null) {
        deepCleanRuntimeState.deepCleanPhase = null;
        deepCleanRuntimeState.deepCleanSelection = null;
    }
}

export function showInitialSelectionError(error) {
    setDeepCleanWorkspaceHeader('深度清理无法完成', '请查看错误信息后结束当前工作区。');
    $('#blai-deep-clean-content').html(`
        <section class="blai-deep-clean-state blai-deep-clean-error-state" aria-label="深度清理错误">
            <i class="blai-ico blai-ico-triangle-alert" aria-hidden="true"></i>
            <p class="blai-deep-clean-error">${deepCleanSafeHtml(error?.message || error)}</p>
            <button id="blai-deep-clean-close" type="button">关闭</button>
        </section>
    `);
}

const deepCleanScanStageLabels = {
    prepare: '准备资源',
    read: '读取内容',
    analyze: '分析规则',
    summarize: '汇总结果',
};

export function deepCleanMeasuredProgress(progress = {}) {
    const current = Number(progress.current);
    const total = Number(progress.total);
    if (!Number.isFinite(current) || !Number.isFinite(total) || current < 0 || total <= 0 || current > total) return null;
    return { current, total, percent: Math.round((current / total) * 100) };
}

function deepCleanFrozenContentItems() {
    return deepCleanRuntimeState.deepCleanSelection?.run?.contentItems || [];
}

export function deepCleanReviewIdentity(item = {}) {
    const locator = item.locator || {};
    const hiddenSuffix = item.isHidden === true ? ' · 已隐藏' : '';
    const messageNumber = Number.isInteger(locator.messageIndex) ? ` · 消息 ${locator.messageIndex + 1}` : '';
    if (item.kind === 'user-message') return `聊天${messageNumber} · 用户${hiddenSuffix}`;
    if (item.kind === 'assistant-swipe') return `聊天${messageNumber}${Number.isInteger(locator.swipeIndex) ? ` · Swipe ${locator.swipeIndex + 1}` : ''}${hiddenSuffix}`;
    if (item.kind === 'embedded-world-book-entry') {
        const ownerName = String(item.ownerDisplayName || locator.characterKey || '').trim();
        const entryName = String(item.displayName || '').trim() || '世界书条目';
        return `内嵌世界书 · ${ownerName} · ${entryName}`;
    }
    if (item.kind === 'external-world-book-entry') {
        const entryName = String(item.displayName || '').trim() || '世界书条目';
        return `世界书 · ${locator.worldBookKey || '世界书'} · ${entryName}`;
    }
    return '内容项';
}

export function deepCleanBatchSummaryBodyHtml({ title, itemIndexes, sourceCharacterCount, status, emptyText, showContents = true }) {
    const contentItems = deepCleanFrozenContentItems();
    const indexes = Array.isArray(itemIndexes) ? itemIndexes : [];
    const identities = showContents ? indexes
        .map((itemIndex) => contentItems[itemIndex])
        .filter(Boolean)
        .map((item) => deepCleanReviewIdentity(item)) : [];
    return `
        <header class="blai-deep-clean-batch-head"><h3>${deepCleanSafeHtml(title)}</h3></header>
        <div class="blai-deep-clean-batch-body">
            ${indexes.length ? `
                <div class="blai-deep-clean-batch-metrics">
                    <span><strong>${Number(sourceCharacterCount || 0).toLocaleString('zh-CN')}</strong> 字符</span>
                    <i aria-hidden="true">·</i>
                    <span><strong>${indexes.length}</strong> 个内容项</span>
                </div>
            ` : ''}
            ${status ? `<p class="blai-deep-clean-batch-status"><span aria-hidden="true"></span>${deepCleanSafeHtml(status)}</p>` : ''}
            ${identities.length ? `
                <div class="blai-deep-clean-batch-contents">
                    <h4>内容</h4>
                    <ul>${identities.map((identity) => `<li>${deepCleanSafeHtml(identity)}</li>`).join('')}</ul>
                </div>
            ` : `<p class="blai-deep-clean-batch-empty">${deepCleanSafeHtml(emptyText || '没有后续审核批次。')}</p>`}
        </div>
    `;
}

export function deepCleanBatchSummaryHtml(options = {}) {
    return `<aside class="blai-deep-clean-batch-summary">${deepCleanBatchSummaryBodyHtml(options)}</aside>`;
}

export function renderDeepCleanScanProgress(progress = {}) {
    const stage = deepCleanScanStageLabels[progress.stage] || '准备资源';
    const measuredProgress = deepCleanMeasuredProgress(progress);
    const detail = measuredProgress
        ? `${measuredProgress.current.toLocaleString('zh-CN')} / ${measuredProgress.total.toLocaleString('zh-CN')} · ${measuredProgress.percent}%`
        : '进行中';
    const stageOrder = ['prepare', 'read', 'analyze', 'summarize'];
    const activeIndex = Math.max(stageOrder.indexOf(progress.stage), 0);
    const stages = stageOrder.map((stageName, index) => ({
        label: deepCleanScanStageLabels[stageName],
        state: index < activeIndex ? 'complete' : (index === activeIndex ? 'active' : 'pending'),
    }));
    const frozenItems = deepCleanRuntimeState.deepCleanSelection?.run?.contentItems || [];
    setDeepCleanWorkspaceHeader('深度清理进行中', '扫描冻结资源；不会写入正式数据。');
    $('#blai-deep-clean-content').html(`
        <div class="blai-deep-clean-processing" aria-label="深度清理扫描进度">
            <main class="blai-deep-clean-processing-main">
                <div class="blai-deep-clean-processing-intro">
                    <h3>深度清理进行中</h3>
                    <p>正在读取并分析本次选择的真实内容项。</p>
                </div>
                <ol class="blai-deep-clean-pipeline">
                    ${stages.map((entry, index) => `
                        <li class="is-${entry.state}">
                            <span class="blai-deep-clean-pipeline-marker">${entry.state === 'complete' ? '<i class="blai-ico blai-ico-check" aria-hidden="true"></i>' : ''}</span>
                            <div>
                                <strong>${deepCleanSafeHtml(entry.label)}</strong>
                                ${index === activeIndex ? `
                                    <span>${deepCleanSafeHtml(detail)}</span>
                                    ${measuredProgress ? `<progress class="is-determinate" value="${measuredProgress.current}" max="${measuredProgress.total}" aria-label="${deepCleanSafeHtml(stage)}"></progress>` : ''}
                                ` : ''}
                            </div>
                        </li>
                    `).join('')}
                </ol>
                ${renderDeepCleanStopButton()}
            </main>
            ${deepCleanBatchSummaryHtml({
        title: '扫描摘要',
        itemIndexes: frozenItems.map((_, itemIndex) => itemIndex),
        sourceCharacterCount: frozenItems.reduce((total, item) => total + String(item.originalText || '').length, 0),
        emptyText: progress.stage === 'read' ? '正在读取内容项。' : '建立审核批次后显示具体内容。',
        showContents: false,
    })}
        </div>
    `);
}

export function renderDeepCleanScanResult(scanResult = {}) {
    const affectedByType = scanResult.affectedByType || {};
    const metrics = [
        ['已扫描内容项', scanResult.scannedItemCount],
        ['命中内容项', scanResult.affectedItemCount],
        ['程序命中次数', scanResult.programHitCount],
        ['AI 匹配次数', scanResult.aiHitCount],
        ['待处理字符', scanResult.pendingCharacterCount],
    ];
    const categories = [
        ['Message', '聊天记录'],
        ['World Book', '世界书'],
    ];
    const directProgramApply = deepCleanRuntimeState.deepCleanSelection?.run?.input?.processingMode === 'program'
        && deepCleanRuntimeState.deepCleanSelection?.run?.input?.programApplyPolicy === 'direct';
    setDeepCleanWorkspaceHeader(
        '扫描结果',
        '',
        deepCleanHeaderCloseAction(),
        deepCleanHeaderBackAction('id="blai-deep-clean-back-to-selection"', '上一步'),
    );
    $('#blai-deep-clean-content').html(`
        <section class="blai-deep-clean-result" aria-label="深度清理扫描结果">
            <header><h3>扫描完成</h3><p>已冻结内容并按当前规则预扫，尚未改写或写入。</p></header>
            <div class="blai-deep-clean-scan-metrics">
                ${metrics.map(([label, value]) => `<div><span>${deepCleanSafeHtml(label)}</span><strong>${Number(value) || 0}</strong></div>`).join('')}
            </div>
            <p class="blai-deep-clean-scan-note">内容项包括聊天消息和世界书条目。同一内容项可多次命中；待处理字符只计命中内容的原文。</p>
            ${Number(scanResult.deduplicatedEmbeddedCount) > 0 ? `<p class="blai-deep-clean-scan-note blai-deep-clean-scan-dedupe">已跳过 ${Number(scanResult.deduplicatedEmbeddedCount)} 条内嵌世界书副本，避免重复处理。执行时会覆盖同名内嵌条目。</p>` : ''}
            <section class="blai-deep-clean-scan-categories" aria-labelledby="blai-deep-clean-scan-categories-title">
                <h3 id="blai-deep-clean-scan-categories-title">命中内容项分布</h3>
                ${categories.map(([key, label]) => `<div><span>${deepCleanSafeHtml(label)}</span><strong>${Number(affectedByType[key]) || 0}</strong></div>`).join('')}
            </section>
        </section>
    `);
    // 预览/写入固定在底栏，不跟随内容；底栏不画分隔线，与其它对话框底栏同一组按钮令牌。
    $('#blai-deep-clean-footer').html(`
        <div class="blai-deep-clean-actions">
            <button id="blai-deep-clean-preview" class="blai-deep-clean-secondary-action" type="button" aria-label="预览并筛选" title="预览并筛选">预览</button>
            <button id="blai-deep-clean-process-program" class="blai-deep-clean-primary-action" type="button">${directProgramApply ? '直接写入' : '开始清理'}</button>
        </div>
    `).prop('hidden', false);
}

export const deepCleanBatchStageLabels = {
    waiting: '等待开始',
    'program-processing': '程序处理',
    'ai-planning': 'AI 规划',
    'ai-processing': '等待 AI 返回',
    'proposed-ready': '准备审核',
    'direct-applying': '直接应用',
    'batch-applied': '批次已应用',
    prepared: '已就绪',
    failed: '下一批处理失败',
};

