/** Owns the rule grid and shared escaped previews for search and editing. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { rulesUiState, markRulesUiDirty } from './state.js';
import { countEnabledAiSubRules, isRuleActivationWarningEnabled, ruleRisk } from './model.js';
import { syncPresetSaveStateUI } from '../presets/view.js';
import { safeHtml } from '../ui/html.js';

export function formatReplacementCandidatePreview(value) {
    const normalized = String(value ?? '').replace(/\r/g, '');
    return normalized ? safeHtml(normalized).replace(/\n/g, ' ↵ ') : '【直接删除】';
}

export function formatReplacementPreview(replacements, mode = 'text') {
    if (!Array.isArray(replacements) || replacements.length === 0) return '【直接删除】';
    if (mode === 'regex') {
        return replacements.map((value) => `〔${formatReplacementCandidatePreview(value)}〕`).join(' / ');
    }
    return replacements.map(formatReplacementCandidatePreview).join(', ');
}

export function getRewriteMode(sub) {
    return sub?.rewriteMode === 'ai' ? 'ai' : 'program';
}

export function formatAiRuleStatus(ai, issue) {
    if (issue === 'disabled') return 'AI 已关闭';
    if (issue === 'incomplete-config') return 'AI API 未配齐';
    if (issue === 'invalid-request-options') return 'AI 请求参数有误';
    if (issue === 'tavern-helper-unavailable') return 'TavernHelper 不可用';
    if (issue) return 'AI 接口配置有误';
    return ai.autoTriggerEnabled === true ? 'AI 自动' : 'AI 手动';
}

export function formatAiRuleInspection(result, settings) {
    const lines = ['最近助手回复 · 本地检查，未发送请求'];
    if (result.program) {
        lines.push(`${result.retained ? '保留的原文' : '当前正文'} · 命中程序规则 ${result.program.hits.length} 条`);
        if (result.program.reason) lines.push(result.program.reason);
    }
    if (result.reason) {
        lines.push(result.reason);
        if (result.missingScope) lines.push('请核对「改写配置 → 日常 AI 改写」的正文标签，或选择「整条消息」。');
        return lines.join('\n');
    }
    lines.push(`按手动改写范围，命中 ${result.ruleCount} 条 AI 规则，合并为 ${result.targetCount} 个目标`);
    const status = formatAiRuleStatus(settings.aiRewrite, result.issue);
    lines.push(result.issue ? `${status}，当前无法发送 AI 请求。` : `${status}，实际是否改写由模型结合上下文判断。`);
    if (result.blankCount) lines.push(`其中 ${result.blankCount} 条没有 AI 指令，不会为模型提供改写要求。`);
    if (result.multiple.length) {
        lines.push('', `多规则命中 ${result.multiple.length} 个目标（按组内规则编号）`);
        for (const { index, groups, overlap } of result.multiple.slice(0, 5)) {
            const labels = Array.from(groups, ([group, subs]) => {
                const name = settings.rules[group]?.name || `规则组 ${group + 1}`;
                const numbers = Array.from(subs, sub => sub + 1).sort((a, b) => a - b);
                return `${name} ${numbers.join('、')}`;
            });
            lines.push(`目标 ${index + 1} · ${overlap ? '范围重叠' : '不同位置'} · ${labels.join('，')}`);
        }
        if (result.multiple.length > 5) lines.push('仅列出前 5 个多规则目标。');
    }
    return lines.join('\n');
}

export function showRuleReport(result, settings) {
    $('#blai-rule-report-summary').text(formatAiRuleInspection(result, settings));
    const section = (label, hits = []) => {
        if (!hits.length) return '';
        const items = hits.map(({ group, index }) => {
            const name = safeHtml(settings.rules[group]?.name || '规则组 ' + (group + 1));
            return `<button type="button" class="blai-report-locate" data-index="${group}" data-sub-index="${index}">${name} · 第 ${index + 1} 条 ↗</button>`;
        });
        return `<details><summary>${label} · ${hits.length} 条</summary>${items.join('')}</details>`;
    };
    $('#blai-rule-report-details').html(section('程序规则命中', result.program?.hits) + section('AI 规则命中', result.aiHits));
    $('#blai-rule-report').prop('hidden', false);
}

export function applyRuleDisplaySort() {
    const grid = document.getElementById('blai-home-rule-grid');
    if (!grid?.querySelectorAll) return;
    const mode = $('#blai-rule-display-sort').val();
    const rules = getAppContext().extension_settings[extensionName].rules;
    const cards = [...grid.querySelectorAll('.blai-home-card')];
    cards.sort((a, b) => {
        const i = Number(a.dataset.index);
        const j = Number(b.dataset.index);
        if (mode === 'name') return String(rules[i]?.name || '').localeCompare(rules[j]?.name || '', 'zh') || i - j;
        return mode === 'reverse' ? j - i : i - j;
    });
    for (const card of cards) grid.appendChild(card);
}

export function getRulePreviewTagText(mode = 'text') {
    if (mode === 'regex') return '正则';
    if (mode === 'simple') return '简易';
    return '普通';
}

export function getRuleSourcePreviewText(sub = {}) {
    const mode = sub.mode || 'text';
    return safeHtml((sub.targets || []).join(mode === 'text' ? ', ' : ' | ')) || '（空）';
}

function randomChoiceLabel(sub) {
    const count = Array.isArray(sub.replacements) ? sub.replacements.length : 0;
    if (count < 2) return '';
    return getRewriteMode(sub) === 'ai' ? `程序回退随机 ${count} 项` : `随机替换 · ${count} 项`;
}

export function getRuleReplacementPreviewText(sub) {
    const preview = formatReplacementPreview(sub.replacements, sub.mode);
    const random = randomChoiceLabel(sub);
    if (random) return `${random} · ${preview}`;
    return getRewriteMode(sub) === 'ai' ? '程序回退 · ' + preview : preview;
}

export function focusLatestRuleCard() {
    const container = document.getElementById('blai-home-rule-grid');
    if (!container) return;

    const cards = container.querySelectorAll('.blai-home-card');
    const latestCard = [...cards].find(card => Number(card.dataset?.index) === cards.length - 1) || cards[cards.length - 1];
    if (!latestCard) return;

    const page = container.closest('.page-panel.active');
    if (!page?.clientHeight) return;

    const pageRect = page.getBoundingClientRect();
    const cardRect = latestCard.getBoundingClientRect();
    if (cardRect.top < pageRect.top || cardRect.height > page.clientHeight) {
        page.scrollBy({ top: cardRect.top - pageRect.top, behavior: 'smooth' });
    } else if (cardRect.bottom > pageRect.bottom) {
        page.scrollBy({ top: cardRect.bottom - pageRect.bottom, behavior: 'smooth' });
    }

    latestCard.classList.remove('blai-highlight-flash');
    void latestCard.offsetWidth;
    latestCard.classList.add('blai-highlight-flash');

    window.setTimeout(() => {
        latestCard.classList.remove('blai-highlight-flash');
    }, 1600);
}

function syncRuleSummaryUI() {
    const rules = getAppContext().extension_settings[extensionName]?.rules || [];
    $('#blai-rule-group-count').text(String(rules.length));
    $('#blai-ai-rule-count').text(String(countEnabledAiSubRules(rules)));
    $('#blai-rule-report').prop?.('hidden', true);
    const active = rules.filter(group => group.enabled !== false);
    const enabled = active.flatMap(group => (group.subRules || []).filter(sub => sub.enabled !== false));
    const program = enabled.filter(sub => getRewriteMode(sub) === 'program');
    const deleting = enabled.filter(sub => ruleRisk(null, sub));
    const fallback = deleting.filter(sub => getRewriteMode(sub) === 'ai').length;
    const high = active.filter(group => group.subRules?.some(sub => sub.enabled !== false)
        && isRuleActivationWarningEnabled(group)).length;
    const empty = active.filter(group => !group.subRules?.some(sub => sub.enabled !== false)).length;
    const risks = [fallback && fallback + ' 条 AI 规则回退时可能删除文字',
        deleting.length > fallback && (deleting.length - fallback) + ' 条程序规则含删除操作',
        high && high + ' 个高风险组已开启', empty && empty + ' 个开启的组没有可用规则'].filter(Boolean);
    $('#blai-active-group-count').text?.(String(active.length));
    $('#blai-program-rule-count').text?.(String(program.length));
    $('#blai-rule-risk-summary').text?.(risks.join(' · '));
    $('#blai-show-risk-rules').prop?.('hidden', !deleting.length && !high);
    $('#blai-rule-risks').prop?.('hidden', !risks.length);
    $('#blai-no-ai-rules').prop?.('hidden', enabled.length !== program.length);
    syncPresetSaveStateUI();
    return rules;
}

export function applyRuleEnabledStateToDom(indexes, enabled) {
    const selected = new Set((Array.isArray(indexes) ? indexes : [indexes]).map(Number));
    document.querySelectorAll('#blai-home-rule-grid .blai-home-card').forEach((card) => {
        const index = Number(card.dataset.index);
        if (!selected.has(index)) return;
        card.classList.toggle('blai-is-disabled', !enabled);
        const input = card.querySelector('.blai-rule-toggle');
        if (input) input.checked = enabled;
        const group = getAppContext().extension_settings[extensionName].rules[index];
        const caption = card.querySelector('.blai-group-state');
        if (caption && group) caption.textContent = groupState(group);
        const body = card.querySelector('.blai-home-card-body');
        if (body && group) body.innerHTML = renderRulePreviews(group.subRules, index,
            card.querySelector('.blai-home-card-count')?.getAttribute('aria-expanded') === 'true', enabled);
    });
    syncRuleSummaryUI();
}

function groupState(group) {
    const rows = group.subRules || [];
    return group.enabled === false ? '整组已停用 · ' + rows.length + ' 条'
        : rows.filter(row => row.enabled !== false).length + ' / ' + rows.length + ' 已开启';
}

function groupHeading(group) {
    const rows = group.subRules || [];
    const kinds = new Set(rows.map(getRewriteMode));
    const kind = kinds.size > 1 ? '混合规则' : kinds.has('ai') ? 'AI 改写' : '程序替换';
    const optional = /（(?:AI|程序)，可选）$/u.test(group.name);
    return [rows.length && kind, optional && '可选', isRuleActivationWarningEnabled(group) && '高风险'].filter(Boolean).join(' · ');
}

function renderRulePreviews(subRules, index, expanded = false, enabled = true) {
    const first = subRules.findIndex(sub => sub.enabled !== false);
    if (!expanded && (!enabled || first < 0)) {
        return '<div class="blai-home-card-empty">' + (enabled ? '组内规则均已停用' : '开启后沿用组内开关设置') + '</div>';
    }
    const visible = expanded ? subRules : [subRules[first]];
    return visible.map((sub, offset) => {
        const subIndex = expanded ? offset : first;
        const mode = sub.mode || 'text';
        const source = getRuleSourcePreviewText(sub);
        const ai = getRewriteMode(sub) === 'ai';
        const aiRandom = ai && randomChoiceLabel(sub);
        const risk = ruleRisk(null, sub);
        const target = ai ? ['AI 改写', aiRandom, risk || (expanded ? '已设置程序回退' : ''),
            expanded && (sub.aiPromptTemplate?.trim() ? '有专用要求' : '无专用要求')].filter(Boolean).join(' · ')
            : getRuleReplacementPreviewText(sub);
        const remark = safeHtml(String(sub.remark || '').trim());
        const quick = expanded ? `<button type="button" class="blai-rule-quick" data-index="${index}" data-sub-index="${subIndex}"
            aria-label="${sub.enabled === false ? '启用' : '停用'}第 ${subIndex + 1} 条规则">${sub.enabled === false ? '启用' : '停用'}</button>` : '';
        const label = sub.enabled === false ? '已停用' : getRulePreviewTagText(mode);
        return `<div class="blai-rule-preview-row">
            <button type="button" class="blai-home-rule-item${sub.enabled === false ? ' blai-is-disabled' : ''}"
                data-index="${index}" data-sub-index="${subIndex}" title="编辑第 ${subIndex + 1} 条规则">
                ${expanded ? `<strong class="blai-rule-remark">${subIndex + 1}　${remark || (ai ? 'AI 改写' : '程序替换')}</strong>` : ''}
                <span class="blai-home-rule-badge">${label}</span>
                <span class="blai-home-source-text">${!expanded && remark ? remark : source}</span>
                <i class="fas fa-arrow-right blai-home-rule-arrow" aria-hidden="true"></i>
                <span class="blai-home-target-text${aiRandom ? ' blai-home-ai-random' : ''}"${risk ? ' data-delete-risk' : ''}>${ai ? '<i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> ' : ''}${target}</span>
            </button>${quick}</div>`;
    }).join('');
}

export function toggleRulePreview(button) {
    const $button = $(button);
    const index = $button.data('index');
    const group = getAppContext().extension_settings[extensionName].rules[index];
    const subRules = group?.subRules;
    if (!subRules?.length) return;
    const expanded = $button.attr('aria-expanded') !== 'true';
    $button.attr('aria-expanded', String(expanded)).attr('title', expanded ? '收起预览' : '展开组内规则');
    $('#blai-rule-preview-' + index).html(renderRulePreviews(subRules, index, expanded, group.enabled !== false));
}

export function syncBatchSelectionUI(count) {
    $('#blai-batch-count').text(`已选 ${count} 组`);
    $('#blai-btn-batch-transfer').prop('disabled', count === 0);
    $('#blai-btn-batch-enable').prop('disabled', count === 0);
    $('#blai-btn-batch-disable').prop('disabled', count === 0);
    $('#blai-btn-batch-delete').prop('disabled', count === 0);
}

export function renderTags() {
    const rules = syncRuleSummaryUI();
    const container = $('#blai-home-rule-grid');
    if (!container.length) return;
    if (!rulesUiState.rulesUiDirty && container.children().length > 0) return;

    const html = rules.map((r, i) => {
        const name = safeHtml(String(r.name || '').replace(/（(?:AI|程序)(?:，可选|，高风险)?）$/u, '')) || `未命名规则组 ${i + 1}`;
        const subRules = r.subRules || [];
        const countHtml = subRules.length > 0
            ? `<button class="blai-home-card-count" type="button" data-index="${i}" aria-controls="blai-rule-preview-${i}" aria-expanded="false" title="展开组内规则">
                    <span class="blai-group-state">${groupState(r)}</span> <i class="fas fa-chevron-down" aria-hidden="true"></i>
                </button>`
            : `<span class="blai-home-card-count">${subRules.length} 条</span>`;
        const bodyHtml = subRules.length
            ? `<div class="blai-home-card-body" id="blai-rule-preview-${i}">${renderRulePreviews(subRules, i, false, r.enabled !== false)}</div>`
            : '<div class="blai-home-card-empty">此组暂无规则</div>';

        const isEnabled = r.enabled !== false;
        const riskIndicatorHtml = isRuleActivationWarningEnabled(r)
            ? `<i class="fas fa-triangle-exclamation blai-rule-risk-indicator blai-home-card-risk"
                  data-index="${i}"
                  title="查看启用风险提示"
                  aria-label="查看高风险规则组提示"
                  role="button"
                  tabindex="0"></i>`
            : '';
        const checkedAttr = isEnabled ? 'checked' : '';

        return `
            <article class="blai-home-card blai-home-section ${!isEnabled ? 'blai-is-disabled' : ''}" data-index="${i}">
                <header class="blai-home-card-header">
                    <div class="blai-home-card-heading">
                        <label class="blai-batch-checkbox-label blai-home-selection-control" title="选择此规则组">
                            <input type="checkbox" class="batch-item-checkbox" data-index="${i}">
                            <span class="blai-home-selection-indicator" aria-hidden="true"></span>
                            <span class="blai-visually-hidden">选择 ${name}</span>
                        </label>
                        <label class="blai-home-enabled-control" title="启用或停用此规则组">
                            <input type="checkbox" class="blai-rule-toggle" data-index="${i}" ${checkedAttr}>
                            <span class="blai-switch-track" aria-hidden="true"><span></span></span>
                            <span class="blai-home-card-title">${name}</span>
                        </label>
                    </div>
                    <div class="blai-home-card-actions">
                        ${riskIndicatorHtml}
                        ${countHtml}
                        <button class="blai-rule-edit blai-home-card-menu" type="button" data-index="${i}" title="编辑规则组" aria-label="编辑规则组 ${name}"><i class="fas fa-ellipsis-vertical" aria-hidden="true"></i></button>
                    </div>
                </header>
                <div class="blai-rule-kind">${groupHeading(r)}</div>
                ${bodyHtml}
            </article>`;
    }).join('');

    container.html(html || '<div class="blai-home-empty-state"><i class="fas fa-folder-open" aria-hidden="true"></i><strong>当前没有规则组</strong><span>点击“新建规则组”开始添加规则</span></div>');
    if ($('#blai-rule-display-sort').val?.()) applyRuleDisplaySort();
    syncBatchSelectionUI(0);
    markRulesUiDirty(false);
}
