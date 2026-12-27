// Owns Scope Tag DOM projection. Reads Scope/settings state but does not mutate or persist it.
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { showResponsivePage } from '../ui/shell.js';
import { closeModal, openModal } from '../ui/modal.js';
import { safeHtml } from '../ui/html.js';
import { bindInlineHelpSlots } from '../ui/inlineHelp.js';
import { getAiSettingsIssue } from '../aiRewrite/task.js';
import { compileAiMatchers, getAiXmlScopeTag } from '../aiRewrite/matching.js';
import { getScopeConflict, inspectLatestScope } from './inspection.js';
import {
    DEFAULT_SCOPE_TAG_GROUP_ID, DEFAULT_SCOPE_TAG_GROUP_NAME, getMissingBuiltinKeys, getScopeTagRows, mergeScopeTagsWithBuiltins,
    normalizeScopeTagCollapsedGroupList, normalizeScopeTagGroupList,
} from './model.js';

export function bindScopeHelp() {
    bindInlineHelpSlots('blai-clean-', [
        ['save', '自动保存'], ['mode', '标签净化范围'], ['tags', '添加和管理标签'],
        ['body', '正文改写范围'], ['user', '用户输入与发言'], ['persona', '用户人设'], ['comments', 'AI 注释保护'], ['deep', '深度清理'],
    ]);
}

function getScopeTagGroupsForSettings(settings = {}) {
    return normalizeScopeTagGroupList(settings?.scopeTagGroups);
}

function getScopeTagCollapsedGroupSet(settings = {}, groups = []) {
    return new Set(normalizeScopeTagCollapsedGroupList(settings?.scopeTagCollapsedGroups, groups));
}

function getScopeTagDisplayGroupId(scopeTag, groupIds) {
    const groupId = String(scopeTag?.groupId || DEFAULT_SCOPE_TAG_GROUP_ID).trim() || DEFAULT_SCOPE_TAG_GROUP_ID;
    return groupIds.has(groupId) ? groupId : DEFAULT_SCOPE_TAG_GROUP_ID;
}

function buildScopeTagChipHtml(scopeTag, editId) {
    const isEnabled = scopeTag.enabled !== false;
    const checkedAttr = isEnabled ? 'checked' : '';
    const activeClass = scopeTag.id === editId ? 'is-active' : '';
    const disabledClass = isEnabled ? '' : 'is-disabled';
    const labelText = String(scopeTag.label || '').trim();
    const examples = scopeTag.members.map(tag =>
        tag.startTag + '…' + tag.endTag + (scopeTag.partial ? (tag.enabled ? '（已启用）' : '（已停用）') : ''));
    const primaryText = labelText || scopeTag.startTag;
    const chipTitle = `${primaryText} · ${examples.join(' 或 ')}`;
    return `
        <div class="blai-clean-tag-item ${activeClass} ${disabledClass}" data-id="${safeHtml(scopeTag.id)}">
            <label class="blai-clean-tag-switch" title="启用或停用该标签">
                <input type="checkbox" class="blai-clean-tag-toggle-input" aria-label="启用${safeHtml(primaryText)}" data-id="${safeHtml(scopeTag.id)}" ${checkedAttr}>
                <span class="blai-switch-track" aria-hidden="true"><span></span></span>
            </label>
            <button type="button" class="blai-clean-tag-copy" data-id="${safeHtml(scopeTag.id)}" title="${safeHtml(chipTitle)}">
                <span class="blai-clean-tag-heading">
                    <span class="blai-clean-tag-title">${safeHtml(primaryText)}</span>
                    ${scopeTag.builtin ? '<small class="blai-clean-badge">内置</small>' : ''}
                    ${scopeTag.members.length > 1 ? '<small class="blai-clean-badge">包含 2 种标签</small>' : ''}
                    ${scopeTag.partial ? '<small class="blai-clean-badge">部分启用</small>' : ''}
                </span>
                <code class="blai-clean-tag-code">${examples.map(text => `<span>${safeHtml(text)}</span>`).join(' 或 ')}</code>
            </button>
            <div class="blai-clean-tag-actions">
                <button type="button" class="blai-clean-tag-action blai-clean-tag-edit" data-id="${safeHtml(scopeTag.id)}" title="编辑标签" aria-label="编辑标签"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16-.8 4.8L8 20l10.5-10.5-4-4L4 16Z"/><path d="m12.8 7.2 4 4"/></svg></button>
                <button type="button" class="blai-clean-tag-action blai-clean-tag-delete" data-id="${safeHtml(scopeTag.id)}" title="删除标签" aria-label="删除标签"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg></button>
            </div>
        </div>
    `;
}

function scopeModeHint(insideOnly, count) {
    if (!count) return insideOnly
        ? '尚未启用任何标签，当前不会净化内容'
        : '未启用标签保护，当前不限制净化范围';
    return insideOnly
        ? `仅净化已选的 ${count} 项标签内的内容，其他文字保留`
        : `已启用 ${count} 项保护，净化其余内容`;
}

export function showScopeInspection() {
    const report = inspectLatestScope();
    const $result = $('#blai-scope-report');
    if (report.reason) {
        $result.text(report.reason);
    } else {
        const matched = report.tags.filter(tag => tag.matched).length;
        const status = (hits, reason) => hits ? `命中 ${hits} 处` : safeHtml(reason);
        const rows = report.tags.map(tag =>
            `<li>${tag.matched ? '已匹配' : '未找到'} · ${safeHtml(tag.label)} ${safeHtml(tag.names.join(' / '))}</li>`).join('');
        $result.html(`
            <strong>最近助手回复 · ${report.mode === 'protect' ? '跳过标签内' : '仅处理标签内'}</strong>
            <p>程序替换 · ${status(report.programHits, report.programReason)}</p>
            <p>AI 范围 · ${safeHtml(report.body)} · ${status(report.aiHits, report.aiReason)}</p>
            ${report.aiEnabled ? '' : '<p>AI 改写未启用，仅检查规则</p>'}
            ${rows ? `<details><summary>已匹配 ${matched} / ${report.tags.length} 项启用标签</summary><ul>${rows}</ul></details>` : '<p>未启用标签</p>'}
            <p>结果仅反映检查时的回复，命中不代表最终修改</p>`);
    }
    $result.prop('hidden', false);
    $('#blai-scope-inspect').attr('aria-expanded', 'true');
    $('#blai-scope-inspect-label').text('收起检查结果');
}

export function hideScopeInspection() {
    $('#blai-scope-report').prop('hidden', true).empty();
    $('#blai-scope-inspect').attr('aria-expanded', 'false');
    $('#blai-scope-inspect-label').text('检查最近回复的净化范围');
}

export function renderDailySettings(settings) {
    const ai = settings.aiRewrite || {};
    const { enabled, autoTriggerEnabled: auto } = ai;
    const issue = enabled && getAiSettingsIssue(ai);
    const hint = issue ? '配置不完整或有误，无法请求模型，命中时可能执行程序回退' : enabled
        ? (auto ? '新回复命中 AI 规则后自动请求模型，也可手动改写' : '仅手动改写，可在改动明细或输入框旁操作')
        : (auto ? '不请求模型，命中 AI 规则时仍可能执行程序回退' : '日常 AI 改写已关闭，普通程序净化仍生效');
    $('#blai-clean-daily-state').text(hint);
    $('#blai-clean-daily-issue').prop('hidden', !issue);
    $('#blai-clean-daily-problem').text(issue?.reason || '');

    // Count enabled subrules once, even when they have several targets. Do not draw a candidate.
    const risky = new Map();
    if (enabled || auto) {
        for (const matcher of compileAiMatchers(settings)) {
            if (!matcher.replacements.length || matcher.replacements.some(value => value == null || value === '')) {
                const group = matcher.ruleName || '合集 ' + (matcher.ruleIndex + 1);
                risky.set(matcher.ruleIndex + '-' + matcher.subRuleIndex, group + ' · 子规则 ' + (matcher.subRuleIndex + 1));
            }
        }
    }
    $('#blai-clean-fallback').prop('hidden', !risky.size);
    $('#blai-clean-fallback-list').text([...risky.values()].join('\n'));
    $('#blai-clean-fallback-text').text(risky.size
        ? `${risky.size} 条 AI 规则含空回退候选，执行程序回退时可能删除命中文字` : '');

    const { startTag, endTag, wholeMessage } = getAiXmlScopeTag(ai);
    $('#blai-clean-body-only').attr('aria-pressed', String(!wholeMessage)).toggleClass('is-active', !wholeMessage);
    $('#blai-clean-body-whole').attr('aria-pressed', String(wholeMessage)).toggleClass('is-active', wholeMessage);
    $('#blai-clean-body-tag').prop('hidden', wholeMessage);
    $('#blai-scope-ai-range').text(wholeMessage
        ? '整条消息 · 回复结束后查找命中片段，仍遵守净化范围'
        : `仅改写 ${startTag}…${endTag} 内的命中片段，缺少完整标签时跳过 AI 改写`);
    const conflict = getScopeConflict(settings);
    $('#blai-rule-report').prop('hidden', true);
    $('#blai-rule-scope-conflict').prop('hidden', !conflict)
        .text(conflict ? '正文标签 ' + conflict + ' 已受保护，请在净化设置中核对范围' : '');
    $('#blai-scope-conflict').prop('hidden', !conflict);
    $('#blai-scope-conflict-message').text(conflict ? `正文标签 ${conflict} 已受保护，请检查「保护标签」列表` : '');
    const legacy = Object.entries(ai.legacyXmlScopes || {});
    $('#blai-clean-old-scopes').prop('hidden', !legacy.length);
    $('#blai-clean-migration').prop('hidden', !legacy.length || ai.scopeMigrationSeen === true);
    $('#blai-clean-old-list').text(legacy.map(([name, tag]) => name + ' · ' + (tag ? '<' + tag + '>' : '整条消息')).join('\n'));
}

export function renderScopeTagsModal() {
    const $list = $('#blai-scope-tags-list');
    if (!$list.length) return;

    const isGroupManageMode = $list.hasClass('blai-is-group-manage-mode');

    const { extension_settings } = getAppContext();
    const settings = extension_settings?.[extensionName] || {};
    const groups = getScopeTagGroupsForSettings(settings);
    const groupIds = new Set(groups.map((group) => group.id));
    const collapsedGroups = getScopeTagCollapsedGroupSet(settings, groups);
    const scopeTags = mergeScopeTagsWithBuiltins(
        settings.scopeTags,
        settings.scopeTagBuiltinDismissed
    );
    const editId = String($('#blai-scope-tag-input').data('scope-edit-id') || '');
    const isEditing = editId !== '';
    const scopeTagMode = settings.scopeTagMode === 'cleanse-inside' ? 'cleanse-inside' : 'protect';
    const isCleanseInsideMode = scopeTagMode === 'cleanse-inside';
    const displayScopeTags = getScopeTagRows(scopeTags);
    const enabledCount = displayScopeTags.filter(row => row.enabled).length;
    hideScopeInspection();
    $('#blai-scope-list-name').text(isCleanseInsideMode ? '净化标签' : '保护标签');
    $('#blai-scope-tag-total-count').text(`${enabledCount} / ${displayScopeTags.length} 已启用`);
    $('#blai-scope-quick-input').attr('placeholder', isCleanseInsideMode ? '例如 <content>//正文' : '例如 <status>//状态栏');
    renderDailySettings(settings);
    $('#blai-scope-manage-hint').prop('hidden', !isGroupManageMode);
    $('#blai-scope-restore').prop('disabled', !getMissingBuiltinKeys(scopeTags, settings.scopeTagBuiltinDismissed).length);
    $('#blai-scope-group-manage-open')
        .toggleClass('is-active', isGroupManageMode)
        .attr('aria-pressed', String(isGroupManageMode))
        .attr('title', isGroupManageMode ? '完成分组管理' : '管理分组')
        .attr('aria-label', isGroupManageMode ? '完成分组管理' : '管理分组')
        .find('.blai-clean-toolbar-button-label')
        .text(isGroupManageMode ? '完成' : '分组管理');
    $('#blai-scope-group-add').prop('hidden', !isGroupManageMode);

    $('#blai-scope-tag-editor-title').text(isEditing ? '编辑标签' : '新增标签');
    $('#blai-scope-tag-save').text('确认');
    $('#blai-scope-tag-reset').text('取消');
    $('#blai-scope-mode-protect')
        .toggleClass('is-active', !isCleanseInsideMode)
        .attr('aria-checked', String(!isCleanseInsideMode));
    $('#blai-scope-mode-cleanse')
        .toggleClass('is-active', isCleanseInsideMode)
        .attr('aria-checked', String(isCleanseInsideMode));
    $('#blai-scope-tags-hint').text(scopeModeHint(isCleanseInsideMode, enabledCount))
        .toggleClass('is-warning', isCleanseInsideMode && !enabledCount);

    const grouped = groups.map((group) => ({ ...group, tags: [] }));
    const groupedMap = new Map(grouped.map((group) => [group.id, group]));
    displayScopeTags.forEach((scopeTag) => {
        const groupId = getScopeTagDisplayGroupId(scopeTag, groupIds);
        const targetGroup = groupedMap.get(groupId) || groupedMap.get(DEFAULT_SCOPE_TAG_GROUP_ID) || grouped[0];
        if (targetGroup) targetGroup.tags.push(scopeTag);
    });

    const html = grouped.map((group, groupIndex) => {
        const isCollapsed = !isGroupManageMode && collapsedGroups.has(group.id);
        const groupTitle = safeHtml(group.name || DEFAULT_SCOPE_TAG_GROUP_NAME);
        const isDefaultGroup = group.id === DEFAULT_SCOPE_TAG_GROUP_ID;
        const activeCount = group.tags.filter((scopeTag) => scopeTag.enabled !== false).length;
        const groupAction = (enable, text) => `<button type="button" class="blai-clean-group-action" data-group-id="${safeHtml(group.id)}" data-enable="${enable}" aria-label="${text} · ${groupTitle}">${text}</button>`;
        const canEnable = activeCount < group.tags.length || group.tags.some(row => row.partial);
        const tagsHtml = group.tags.length > 0
            ? group.tags.map((scopeTag) => buildScopeTagChipHtml(scopeTag, editId)).join('')
            : '<div class="blai-clean-group-empty">此分组暂无标签。</div>';
        const groupHeadHtml = isGroupManageMode
            ? `
                <input type="text" class="blai-clean-group-name-input" data-group-id="${safeHtml(group.id)}" value="${groupTitle}" aria-label="分组名称">
                <div class="blai-clean-group-manager-actions" aria-label="${groupTitle}分组操作">
                    <button type="button" class="blai-clean-tag-action blai-clean-group-move-up" data-group-id="${safeHtml(group.id)}" title="上移分组" aria-label="上移分组" ${groupIndex === 0 ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg></button>
                    <button type="button" class="blai-clean-tag-action blai-clean-group-move-down" data-group-id="${safeHtml(group.id)}" title="下移分组" aria-label="下移分组" ${groupIndex === grouped.length - 1 ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg></button>
                    <button type="button" class="blai-clean-tag-action blai-clean-group-delete" data-group-id="${safeHtml(group.id)}" title="${isDefaultGroup ? '默认分组不可删除' : '删除分组'}" aria-label="${isDefaultGroup ? '默认分组不可删除' : '删除分组'}" ${isDefaultGroup ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/></svg></button>
                </div>
            `
            : `
                <button type="button" class="blai-clean-group-disclosure" data-group-id="${safeHtml(group.id)}" aria-expanded="${String(!isCollapsed)}">
                    <svg class="blai-clean-group-caret" viewBox="0 0 24 24" aria-hidden="true">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                    <span class="blai-clean-group-title">${groupTitle}</span>
                    <span class="blai-clean-group-count">${activeCount} / ${group.tags.length} 已启用</span>
                </button>
                <div class="blai-clean-group-actions">
                    ${canEnable ? groupAction(true, '全部启用') : ''}
                    ${activeCount ? groupAction(false, '全部关闭') : ''}
                </div>
            `;
        return `
            <section class="blai-clean-tag-group" data-group-id="${safeHtml(group.id)}">
                <header class="blai-clean-tag-group-header ${isGroupManageMode ? 'is-managing' : ''}">
                    ${groupHeadHtml}
                </header>
                <div class="blai-clean-tag-group-body"${isCollapsed ? ' hidden' : ''}>
                    <div class="blai-clean-tag-group-items">
                        ${tagsHtml}
                    </div>
                </div>
            </section>
        `;
    }).join('');

    $list.html(html || `<div class="blai-empty-state">${isCleanseInsideMode ? '当前没有标签，新增并启用后才会净化标签内内容。' : '当前没有标签，新增后即可保护对应标签内容。'}</div>`);
}

export function renderScopeTagGroupOptions(groups, selected = $('#blai-scope-tag-group-select').val()) {
    const $select = $('#blai-scope-tag-group-select').empty();
    for (const group of groups) $('<option>').val(group.id).text(group.name).appendTo($select);
    $select.val(groups.some(group => group.id === selected) ? selected : DEFAULT_SCOPE_TAG_GROUP_ID);
}

export function setScopeTagError(message = '', index = 0) {
    const fields = [$('#blai-scope-tag-input'), $('#blai-scope-tag-second')];
    for (const $input of fields) $input.toggleClass('blai-invalid', false).removeAttr('aria-invalid');
    $('#blai-scope-tag-error').toggleClass('is-visible', !!message).text(message);
    if (message) fields[index].toggleClass('blai-invalid', true).attr('aria-invalid', 'true').trigger('focus');
}

export function resetScopeTagEditor() {
    $('#blai-scope-tag-input').val('').data('scope-edit-id', '');
    $('#blai-scope-tag-label-input').val('');
    $('#blai-scope-tag-second').val('');
    $('#blai-scope-tag-second-field').prop('hidden', true);
    $('#blai-scope-tag-group-select').val(DEFAULT_SCOPE_TAG_GROUP_ID);
    setScopeTagError();
    closeModal('#blai-scope-tag-editor-modal');
    renderScopeTagsModal();
}

export function openScopeTagEditor(tag, groups) {
    const second = tag.members[1];
    renderScopeTagGroupOptions(groups, tag.groupId);
    $('#blai-scope-tag-input').val(tag.startTag.slice(1, -1)).data('scope-edit-id', tag.id);
    $('#blai-scope-tag-second-field').prop('hidden', !second);
    $('#blai-scope-tag-second').val(second ? second.startTag.slice(1, -1) : '');
    $('#blai-scope-tag-label-input').val(tag.label);
    setScopeTagError();
    renderScopeTagsModal();
    openModal('#blai-scope-tag-editor-modal', {
        focusSelector: '#blai-scope-tag-input',
        onClose: resetScopeTagEditor,
    });
}

export function closeScopeTagsModal({ reset = false } = {}) {
    if (reset) {
        $('#blai-scope-tags-list').removeClass('blai-is-group-manage-mode');
        resetScopeTagEditor();
    }
    showResponsivePage('overview');
}
