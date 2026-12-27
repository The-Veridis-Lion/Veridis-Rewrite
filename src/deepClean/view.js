// Public Deep Clean view entry and initial resource selection. Lifecycle and writes stay outside the views.
import { normalizeAiGenerationSettings } from '../settings/defaults.js';
import { formatAiSamplingPreview } from '../aiRewrite/samplingPreview.js';
import { getAiXmlScopeTag } from '../aiRewrite/matching.js';
import { deepCleanAiBatchLimits, resolveDeepCleanAiBatchMode } from './aiPlanning.js';
import { deepCleanBodyTag } from './scan.js';
import { offerDeepCleanTourFirstUse } from '../ui/tour.js';
import { deepCleanSafeHtml, deepCleanWideLayout, setDeepCleanClosableHeader } from './workspaceView.js';

export { openDeepCleanInitialSelection, closeDeepCleanWorkspace } from './workspaceView.js';
export {
    renderDeepCleanScanProgress, renderDeepCleanBatchProgress, renderDeepCleanLookaheadProgress, renderDeepCleanApplyProgress,
} from './progressView.js';
export { renderDeepCleanReview } from './reviewView.js';
export {
    renderDeepCleanScanResult, showDeepCleanInitialSelectionError, renderDeepCleanStopped, renderDeepCleanComplete,
} from './resultView.js';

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

function renderDeepCleanChoice({ value, checked, title, detail, kind }) {
    const encodedValue = encodeURIComponent(value);
    return `
        <label class="blai-deep-clean-choice">
            <input type="checkbox" data-deep-clean-resource="${kind}" data-deep-clean-value="${encodedValue}" ${checked ? 'checked' : ''}>
            <span class="blai-deep-clean-choice-copy">
                <span class="blai-deep-clean-choice-title">${deepCleanSafeHtml(title)}</span>
                ${detail ? `<span class="blai-deep-clean-choice-meta">${deepCleanSafeHtml(detail)}</span>` : ''}
            </span>
        </label>
    `;
}

function renderDeepCleanResourceList({ items, selectionKeys, keyName, detailFor, kind }) {
    const selectedKeys = new Set(selectionKeys);
    const orderedItems = [
        ...items.filter((item) => selectedKeys.has(item[keyName])),
        ...items.filter((item) => !selectedKeys.has(item[keyName])),
    ];
    return orderedItems.length
        ? orderedItems.map((item) => renderDeepCleanChoice({
            value: item[keyName],
            checked: selectedKeys.has(item[keyName]),
            title: item.displayLabel,
            detail: detailFor(item),
            kind,
        })).join('')
        : '<p class="blai-deep-clean-empty">没有匹配的资源</p>';
}

const deepCleanResourceTabs = ['character', 'chat', 'persona', 'world-book'];

function deepCleanActiveResourceTab() {
    const requestedTab = String($('#blai-deep-clean-workspace').attr('data-deep-clean-active-resource') || 'character');
    return deepCleanResourceTabs.includes(requestedTab) ? requestedTab : 'character';
}

function deepCleanResourcePanelOptions(selection, kind) {
    const characterNames = new Map(kind === 'chat' ? selection.inventory.characters.map((character) => [character.characterKey, character.displayLabel]) : []);
    return {
        character: {
            title: '角色', items: selection.inventory.characters, selectionKeys: selection.characterKeys,
            keyName: 'characterKey', searchName: 'characters',
            detailFor: (character) => (character.hasEmbeddedWorldBook ? '角色内嵌世界书随角色处理' : character.characterKey),
        },
        chat: {
            title: '聊天分支', items: selection.inventory.chats, selectionKeys: selection.chatKeys,
            keyName: 'key', searchName: 'chats', hasCurrentSearchSelectionActions: true,
            detailFor: (chat) => characterNames.get(chat.characterKey) || chat.characterKey,
        },
        persona: {
            title: 'User 设定', items: selection.inventory.personas, selectionKeys: selection.personaKeys,
            keyName: 'personaKey', searchName: 'personas', hasCurrentSearchSelectionActions: true,
            protectedPersona: selection.protectPersonaDescription,
            detailFor: (persona) => persona.personaKey,
        },
        'world-book': {
            title: '外部世界书', items: selection.inventory.worldBooks, selectionKeys: selection.worldBookKeys,
            keyName: 'worldBookKey', searchName: 'world-books', hasCurrentSearchSelectionActions: true,
            detailFor: (worldBook) => worldBook.worldBookKey,
        },
    }[kind];
}

function resourceCount(selected, total, visible) {
    return visible === total ? `已选择 <strong>${selected}</strong> 项 · 共 ${total} 项` : `匹配 ${visible} 项`;
}

function renderDeepCleanResourcePanel(options) {
    const { kind, title, items, selectionKeys, keyName, searchName, detailFor, hasCurrentSearchSelectionActions } = options;
    if (options.protectedPersona) {
        return `<section id="blai-deep-clean-persona-panel" class="blai-deep-clean-resource-panel" data-deep-clean-resource-panel="persona" role="tabpanel" aria-labelledby="blai-deep-clean-persona-tab">
            <p class="blai-deep-clean-empty">已开启「保护人设描述」，本次深度清理将跳过所有人设</p>
        </section>`;
    }
    const query = deepCleanSearchValue(searchName);
    const visibleItems = items.filter((item) => deepCleanMatchesSearch(item, query));
    return `
        <section id="blai-deep-clean-${kind}-panel" class="blai-deep-clean-resource-panel" data-deep-clean-resource-panel="${kind}" role="tabpanel" aria-labelledby="blai-deep-clean-${kind}-tab">
            <div class="blai-deep-clean-resource-toolbar">
                <div class="blai-deep-clean-search-field">
                    <i class="fas fa-magnifying-glass" aria-hidden="true"></i>
                    <input id="blai-deep-clean-${kind}-search" class="blai-deep-clean-input" type="search" data-deep-clean-search="${searchName}" value="${deepCleanSafeHtml(query)}" placeholder="搜索${title}" aria-label="搜索${title}">
                </div>
                <div class="blai-deep-clean-resource-summary">
                    <span data-deep-clean-resource-count>${resourceCount(selectionKeys.length, items.length, visibleItems.length)}</span>
                    ${hasCurrentSearchSelectionActions ? `
                    <span class="blai-deep-clean-search-selection-actions" ${query.trim() && visibleItems.length ? '' : 'hidden'} aria-label="${title}当前搜索结果选择">
                        <button type="button" data-deep-clean-search-selection="${kind}" data-deep-clean-search-selection-action="select">选择当前结果</button>
                        <button type="button" data-deep-clean-search-selection="${kind}" data-deep-clean-search-selection-action="deselect">取消当前结果</button>
                    </span>
                    ` : ''}
                </div>
            </div>
            <div class="blai-deep-clean-resource-list" aria-label="${title}最终选择">
                ${renderDeepCleanResourceList({ items: visibleItems, selectionKeys, keyName, detailFor, kind })}
            </div>
        </section>
    `;
}

export function updateDeepCleanSelectionProjection(selection, { kind = deepCleanActiveResourceTab(), searchName = null } = {}) {
    if (!selection) return;
    const panel = $(`#blai-deep-clean-${kind}-panel`);
    if (!panel.length) return;
    const options = deepCleanResourcePanelOptions(selection, kind);
    const focusedValue = document.activeElement?.getAttribute('data-deep-clean-value');
    const focusedSource = document.activeElement?.getAttribute('data-deep-clean-resource');
    const query = deepCleanSearchValue(options.searchName);
    const items = options.items.filter(item => deepCleanMatchesSearch(item, query));
    panel.find('.blai-deep-clean-resource-list').html(renderDeepCleanResourceList({ ...options, items, kind }));
    panel.find('.blai-deep-clean-search-selection-actions').prop('hidden', !query.trim() || !items.length);
    if (focusedSource === kind && focusedValue !== null) {
        panel.find(`[data-deep-clean-value="${focusedValue}"]`).trigger('focus');
    }
    panel.find('[data-deep-clean-resource-count]').html(resourceCount(options.selectionKeys.length, options.items.length, items.length));
    if (searchName) return;
    const totalSelected = deepCleanResourceTabs.reduce((total, tab) => total + selection[`${tab === 'world-book' ? 'worldBook' : tab}Keys`].length, 0);
    $('#blai-deep-clean-scan').prop('disabled', !totalSelected);
    $('#blai-deep-clean-final-title').next('p').html(`共选择 <strong>${totalSelected}</strong> 项`);
    for (const tab of deepCleanResourceTabs) {
        const count = selection[`${tab === 'world-book' ? 'worldBook' : tab}Keys`].length;
        $(`#blai-deep-clean-${tab}-tab span`).text(count);
    }
}

const batchOptions = {
    conservative: { label: '保守', advice: '经常截断或漏改时选用' },
    stable: { label: '稳定（推荐）', advice: '适合日常清理' },
    balanced: { label: '均衡', advice: '适合能稳定生成长回复的模型' },
    preset: { label: '跟随 AI 配置' },
};

export function formatDeepCleanBatchHint(selection, aiSettings) {
    const mode = resolveDeepCleanAiBatchMode(selection);
    const batch = deepCleanAiBatchLimits[mode];
    if (!batch) {
        const { maxItemsPerRequest } = normalizeAiGenerationSettings(aiSettings);
        return `使用「AI → 请求设置 → 单次条目」，当前上限为 ${maxItemsPerRequest} 个目标，不另限内容条数`;
    }
    return `${batchOptions[mode].advice}，最多 ${batch.maxItems} 条内容、${batch.maxTargets} 个目标`;
}

function renderOptionHelpButton(option, label) {
    const id = `blai-deep-clean-${option}-help`;
    return `<button id="${id}-toggle" class="blai-deep-clean-help-toggle" type="button" aria-label="${label}说明" aria-expanded="false" aria-controls="${id}">
        <i class="fas fa-circle-question" aria-hidden="true"></i>
    </button>`;
}

function renderAiBatchOption(selection, aiSettings) {
    const mode = resolveDeepCleanAiBatchMode(selection);
    const { maxItemsPerRequest } = normalizeAiGenerationSettings(aiSettings);
    return `
        <div class="blai-deep-clean-option">
            <div class="blai-deep-clean-option-heading">
                <label for="blai-deep-clean-batch-size">单次 AI 请求规模</label>
                ${renderOptionHelpButton('batch', '单次 AI 请求规模')}
            </div>
            <select id="blai-deep-clean-batch-size" class="blai-deep-clean-select" data-deep-clean-option="aiBatchMode" aria-label="单次 AI 请求规模" aria-describedby="blai-deep-clean-batch-hint">
                ${Object.entries(deepCleanAiBatchLimits).map(([id, batch]) => {
                    const size = batch ? `${batch.maxItems} 条 / ${batch.maxTargets} 个目标` : `${maxItemsPerRequest} 个目标`;
                    return `<option value="${id}"${mode === id ? ' selected' : ''}>${batchOptions[id].label} · ${size}</option>`;
                }).join('')}
            </select>
            <small id="blai-deep-clean-batch-hint" aria-live="polite">${deepCleanSafeHtml(formatDeepCleanBatchHint(selection, aiSettings))}</small>
            <small id="blai-deep-clean-batch-help" hidden>一条内容可含多个待改写片段，每段算一个目标。合并越多，请求通常越少，截断或出错风险越高。插件会根据文本长度和输出上限提前分组</small>
            <small id="blai-deep-clean-sampling-preview">${deepCleanSafeHtml(formatAiSamplingPreview(aiSettings, { keepValuesTogether: true }))}</small>
        </div>`;
}

function runModeLabel(selection) {
    if (selection.processingMode === 'program') {
        return `仅程序 · ${selection.programApplyPolicy === 'direct' ? '直接应用' : '批改后应用'}`;
    }
    return `程序 + AI · ${selection.messageAiScope === 'whole-message' ? '整条消息' : '仅正文标签内'}`;
}

function messageScopeHint(selection, aiSettings) {
    if (selection.messageAiScope === 'whole-message') {
        return '改写整条消息中命中规则的片段，已启用的内容保护仍然生效';
    }
    const { tagName } = getAiXmlScopeTag(aiSettings);
    const prefix = tagName ? '' : 'XML 范围留空，默认';
    return `${prefix}仅改写 <${deepCleanBodyTag(tagName)}> 内的命中片段，未找到正文的消息将跳过 AI 改写`;
}

export function updateDeepCleanMessageScope(selection, aiSettings) {
    for (const value of ['body', 'whole-message']) {
        $(`[data-deep-clean-option-value="${value}"]`).attr('aria-pressed', String(selection.messageAiScope === value));
    }
    $('#blai-deep-clean-scope-hint').text(messageScopeHint(selection, aiSettings));
    $('#blai-deep-clean-mode-summary').text(runModeLabel(selection));
}

function renderMessageScope(selection, aiSettings) {
    const whole = selection.messageAiScope === 'whole-message';
    return `<div class="blai-deep-clean-option">
        <div class="blai-deep-clean-option-heading">
            <span id="blai-deep-clean-scope-label">聊天消息改写范围</span>
            ${renderOptionHelpButton('scope', '聊天消息改写范围')}
        </div>
        <div class="blai-deep-clean-option-choices" role="group" aria-labelledby="blai-deep-clean-scope-label" aria-describedby="blai-deep-clean-scope-hint">
            <button type="button" data-deep-clean-option-choice="messageAiScope" data-deep-clean-option-value="body" aria-pressed="${!whole}">仅正文标签内</button>
            <button type="button" data-deep-clean-option-choice="messageAiScope" data-deep-clean-option-value="whole-message" aria-pressed="${whole}">整条消息</button>
        </div>
        <small id="blai-deep-clean-scope-hint" aria-live="polite">${deepCleanSafeHtml(messageScopeHint(selection, aiSettings))}</small>
        <small id="blai-deep-clean-scope-help" hidden>
            <span><b>仅正文标签内</b> 按「AI → XML 处理触发范围」查找正文，适合将正文和状态栏分开的消息</span>
            <span><b>整条消息</b> 适合没有固定标签的消息。标签外的文字也可能作为上下文发给 AI</span>
            <span>只影响聊天消息的 AI 改写。程序规则、角色卡、世界书、人设和 Shujuku 不受此选项影响</span>
        </small>
    </div>`;
}

function renderMode(selection, name, label, choices) {
    return `<fieldset class="blai-deep-clean-option">
        <legend>${label}</legend>
        <div class="blai-deep-clean-option-choices">
            ${choices.map(([value, text]) => `<label>
                <input type="radio" name="blai-deep-clean-${name}" data-deep-clean-option="${name}" value="${value}" ${selection[name] === value ? 'checked' : ''}>
                <span>${text}</span>
            </label>`).join('')}
        </div>
    </fieldset>`;
}

function renderRunSettings(selection, settings, open) {
    const program = selection.processingMode === 'program';
    const direct = selection.programApplyPolicy === 'direct';
    return `<aside class="blai-deep-clean-panel blai-deep-clean-side">
        <details id="blai-deep-clean-controls" class="blai-deep-clean-section" ${open ? 'open' : ''}>
            <summary>
                <span class="blai-deep-clean-panel-head">
                    <span id="blai-deep-clean-options-title"><i class="fas fa-sliders" aria-hidden="true"></i>运行设置</span>
                    <i class="fas fa-chevron-down" aria-hidden="true"></i>
                </span>
                <small><span id="blai-deep-clean-preset-summary">${deepCleanSafeHtml(selection.presetName)}</span> · <span id="blai-deep-clean-mode-summary">${runModeLabel(selection)}</span></small>
            </summary>
            <div class="blai-deep-clean-options">
                <p class="blai-deep-clean-settings-note">
                    <i class="fas fa-circle-info" aria-hidden="true"></i>
                    <span><span>以下设置仅用于本次深度清理，</span><span>不会修改日常净化配置</span></span>
                </p>
                <label class="blai-deep-clean-option"><span>深度清理规则集</span>
                    <select class="blai-deep-clean-select" data-deep-clean-option="presetName" aria-label="深度清理规则集">
                        ${Object.keys(settings.presets || {}).map(name => `<option value="${deepCleanSafeHtml(name)}" ${name === selection.presetName ? 'selected' : ''}>${deepCleanSafeHtml(name)}</option>`).join('')}
                    </select>
                </label>
                ${renderMode(selection, 'processingMode', '处理模式', [['program', '仅程序'], ['program-ai', '程序 + AI']])}
                ${program ? `
                    ${renderMode(selection, 'programApplyPolicy', '应用方式', [['direct', '直接应用'], ['review', '批改后应用']])}
                    <p class="blai-deep-clean-policy">${direct ? '确认扫描结果后按批保存，跳过审核。请先备份' : '每批处理后进入审核，可调整结果'}</p>
                ` : `
                    ${renderAiBatchOption(selection, settings.aiRewrite)}
                    ${renderMessageScope(selection, settings.aiRewrite)}`}
            </div>
        </details>
    </aside>`;
}

export function renderDeepCleanInitialSelection(selection, settings = {}) {
    if (!selection) return;
    const workspace = $('#blai-deep-clean-workspace');
    const activeTab = deepCleanActiveResourceTab();
    const controlsOpen = $('#blai-deep-clean-controls').prop('open') ?? deepCleanWideLayout();
    const tabs = [
        ['character', '角色', selection.characterKeys.length],
        ['chat', '聊天分支', selection.chatKeys.length],
        ['persona', 'User 设定', selection.personaKeys.length],
        ['world-book', '世界书', selection.worldBookKeys.length],
    ];
    const totalSelected = tabs.reduce((total, [, , count]) => total + count, 0);
    workspace.attr('data-deep-clean-active-resource', activeTab);
    setDeepCleanClosableHeader(true);
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <div class="blai-deep-clean-page blai-deep-clean-selection">
            <div class="blai-deep-clean-selection-body">
                ${renderRunSettings(selection, settings, controlsOpen)}
                <main class="blai-deep-clean-panel blai-deep-clean-main">
                    <header class="blai-deep-clean-panel-head">
                        <h2 id="blai-deep-clean-final-title"><i class="fas fa-folder-open" aria-hidden="true"></i>选择资源</h2>
                        <p aria-live="polite">共选择 <strong>${totalSelected}</strong> 项</p>
                    </header>
                    <div class="blai-deep-clean-resource-tabs" role="tablist" aria-label="资源类型">
                        ${tabs.map(([kind, label, count]) => `<button id="blai-deep-clean-${kind}-tab" type="button" role="tab" data-deep-clean-resource-tab="${kind}" aria-controls="blai-deep-clean-${kind}-panel" aria-selected="${activeTab === kind}">${label}<span>${count}</span></button>`).join('')}
                    </div>
                    ${renderDeepCleanResourcePanel({ ...deepCleanResourcePanelOptions(selection, activeTab), kind: activeTab })}
                    ${activeTab === 'chat' ? `<p class="blai-deep-clean-note"><i class="fas fa-database" aria-hidden="true"></i>${selection.inventory.current.groupChat ? '不纳入群聊。' : ''}Shujuku 随所选聊天分支一起处理，无需单独选择</p>` : ''}
                </main>
            </div>
            <footer class="blai-deep-clean-selection-actions">
                <p><i class="fas fa-shield-halved" aria-hidden="true"></i>先扫描所选资源，确认前不会写入数据</p>
                <button id="blai-deep-clean-close" class="blai-deep-clean-secondary-action" type="button">取消并关闭</button>
                <button id="blai-deep-clean-scan" class="blai-deep-clean-primary-action" type="button" ${totalSelected ? '' : 'disabled'}>开始深度清理<i class="fas fa-arrow-right" aria-hidden="true"></i></button>
            </footer>
        </div>
    `);
    offerDeepCleanTourFirstUse();
}

