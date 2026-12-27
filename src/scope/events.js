// Owns Scope tag and group actions and their settings-save boundary.
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { confirmAction, showRiskConfirmModal, showToast } from '../ui/notifications.js';
import {
    openScopeTagEditor, renderScopeTagGroupOptions, renderScopeTagsModal,
    bindScopeHelp, hideScopeInspection, showScopeInspection,
    resetScopeTagEditor, setScopeTagError,
} from './view.js';
import {
    DEFAULT_SCOPE_TAG_GROUP_ID, createScopeTagGroupId, createScopeTagId, getBuiltinScopeTagKeyForStartTag,
    getMissingBuiltinKeys, getScopeTagRows, mergeScopeTagsWithBuiltins,
    normalizeScopeTagBuiltinDismissedList, normalizeScopeTagCollapsedGroupList,
    normalizeScopeTagGroupList, parseScopeTagInput,
} from './model.js';

function parseScopeTagDraft(rawInput, label = '') {
    const text = String(rawInput || '').trim();
    if (!text) return parseScopeTagInput('');
    const [source, ...inlineLabel] = text.split('//');
    const start = `<${source.trim().replace(/[<>]/g, '')}>`;
    const note = label.trim() || inlineLabel.join('//').trim();
    return parseScopeTagInput(note ? `${start}//${note}` : start);
}

function assignKnownGroups(tags, groups) {
    const ids = new Set(groups.map(group => group.id));
    return tags.map(tag => ids.has(tag.groupId) ? tag : { ...tag, groupId: DEFAULT_SCOPE_TAG_GROUP_ID });
}

export function bindScopeEvents() {
    bindScopeHelp();
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const getGroups = () => normalizeScopeTagGroupList(settings.scopeTagGroups);
    const getTags = () => mergeScopeTagsWithBuiltins(settings.scopeTags, settings.scopeTagBuiltinDismissed);
    const getEditId = () => $('#blai-scope-tag-input').data('scope-edit-id') || '';
    const rowFor = (tags, id) => getScopeTagRows(tags).find(row => row.members.some(tag => tag.id === id));

    function saveAndRender(closeEditor = false) {
        saveSettingsDebounced();
        if (closeEditor) resetScopeTagEditor();
        else renderScopeTagsModal();
    }

    function persistScopeTags(tags, { dismissed = settings.scopeTagBuiltinDismissed, closeEditor = false } = {}) {
        settings.scopeTagGroups = getGroups();
        const merged = mergeScopeTagsWithBuiltins(tags, dismissed);
        settings.scopeTagBuiltinDismissed = getMissingBuiltinKeys(merged, dismissed);
        settings.scopeTags = assignKnownGroups(merged, settings.scopeTagGroups);
        saveAndRender(closeEditor);
    }

    function saveScopeTag(rawInput, { editId = '', label = '', groupId = DEFAULT_SCOPE_TAG_GROUP_ID } = {}) {
        const parsed = parseScopeTagDraft(rawInput, label);
        if (!parsed.ok) return parsed.error;
        const tags = getTags();
        const row = editId ? rowFor(tags, editId) : null;
        if (editId && !row) return { message: '该范围标签已不存在' };
        const changes = [parsed.value];
        if (row?.members.length > 1) {
            const second = parseScopeTagDraft($('#blai-scope-tag-second').val());
            if (!second.ok) return { message: '第二个标签名无效，请填写不带属性的标签名', index: 1 };
            changes.push(second.value);
        }
        const dismissed = normalizeScopeTagBuiltinDismissedList(settings.scopeTagBuiltinDismissed);
        for (const [index, { startTag, endTag }] of changes.entries()) {
            const current = row?.members[index];
            const builtinKey = getBuiltinScopeTagKeyForStartTag(startTag) || current?.builtinKey;
            if (tags.some(tag => tag !== current && (tag.startTag === startTag || (builtinKey && tag.builtinKey === builtinKey)))) {
                return { message: '该范围标签已存在，请使用不同的标签名', index };
            }
            if (current?.builtinKey && current.builtinKey !== builtinKey) {
                return { message: '该名称属于其他内置标签，请更换名称', index };
            }
            const entry = {
                id: current?.id || createScopeTagId(), startTag, endTag, label: parsed.value.label,
                groupId, enabled: current?.enabled !== false, builtinKey,
            };
            if (current) tags[tags.indexOf(current)] = entry;
            else tags.push(entry);
        }
        persistScopeTags(tags, { dismissed, closeEditor: !!editId });
        showToast(editId ? '范围标签已更新' : '范围标签已添加');
        return null;
    }

    function saveEditor() {
        const error = saveScopeTag($('#blai-scope-tag-input').val(), {
            editId: getEditId(),
            label: $('#blai-scope-tag-label-input').val(),
            groupId: $('#blai-scope-tag-group-select').val(),
        });
        if (error) setScopeTagError(error.message, error.index);
        return !error;
    }

    function saveQuickTag(event) {
        if (event.type === 'keydown' && (event.key !== 'Enter' || event.originalEvent?.isComposing)) return;
        event.preventDefault();
        const $input = $('#blai-scope-quick-input');
        const text = String($input.val() || '').trim();
        const error = text ? saveScopeTag(text) : { message: '先输入范围标签' };
        if (error) {
            showToast(error.message);
            $input.trigger('focus');
            return;
        }
        $input.val('');
    }

    function editTag(event) {
        event.preventDefault();
        const id = $(this).attr('data-id');
        const row = rowFor(getTags(), id);
        if (row) openScopeTagEditor(row, getGroups());
    }

    function toggleTag() {
        const tags = getTags();
        const row = rowFor(tags, $(this).attr('data-id'));
        if (!row) return;
        const enabled = $(this).prop('checked');
        for (const member of row.members) member.enabled = enabled;
        persistScopeTags(tags);
    }

    const isCurrent = () => getAppContext().extension_settings[extensionName] === settings;
    async function deleteTag(event) {
        event.preventDefault();
        const id = $(this).attr('data-id');
        const row = rowFor(getTags(), id);
        if (!row) return;
        const names = row.members.map(tag => tag.startTag).join('、');
        const target = row.members.length > 1 ? `以下 ${row.members.length} 种标签的配置：${names}` : `标签配置 ${names}`;
        if (!await confirmAction(`确定删除${target}？聊天内容不会被删除。`)) return;
        const tags = getTags();
        if (!isCurrent() || JSON.stringify(rowFor(tags, id)) !== JSON.stringify(row)) return;
        const dismissed = normalizeScopeTagBuiltinDismissedList(settings.scopeTagBuiltinDismissed);
        const ids = new Set(row.members.map(tag => tag.id));
        for (const member of row.members) if (member.builtinKey) dismissed.push(member.builtinKey);
        persistScopeTags(tags.filter(tag => !ids.has(tag.id)), { dismissed, closeEditor: ids.has(getEditId()) });
        showToast('范围标签已删除');
    }

    async function restoreBuiltins() {
        const missing = () => getMissingBuiltinKeys(getTags(), settings.scopeTagBuiltinDismissed);
        const dismissed = missing();
        if (!dismissed.length) return;
        const accepted = await showRiskConfirmModal(
            `将补回 ${dismissed.length} 种内置标签，补回的标签默认关闭。已有标签、备注和启用状态会保留。`,
            { confirmLabel: '确认恢复' });
        if (!accepted || !isCurrent() || JSON.stringify(missing()) !== JSON.stringify(dismissed)) return;
        persistScopeTags(getTags(), { dismissed: [] });
        showToast('已恢复缺失的内置标签，默认关闭');
    }

    function persistGroups(groups) {
        settings.scopeTagGroups = normalizeScopeTagGroupList(groups);
        settings.scopeTagCollapsedGroups = normalizeScopeTagCollapsedGroupList(
            settings.scopeTagCollapsedGroups, settings.scopeTagGroups,
        );
        settings.scopeTags = assignKnownGroups(getTags(), settings.scopeTagGroups);
        saveAndRender();
        renderScopeTagGroupOptions(settings.scopeTagGroups);
    }

    function addGroup() {
        const group = { id: createScopeTagGroupId(), name: '未命名分组' };
        $('#blai-scope-tags-list').addClass('blai-is-group-manage-mode');
        persistGroups([...getGroups(), group]);
        window.setTimeout(() => {
            $(`#blai-scope-tags-list .blai-clean-group-name-input[data-group-id="${group.id}"]`)
                .trigger('focus').trigger('select');
        }, 20);
    }

    function toggleGroupCollapsed(event) {
        if ($(this).hasClass('is-managing') || $(event.target).closest('.blai-clean-group-actions').length) return;
        event.preventDefault();
        const id = $(this).closest('.blai-clean-tag-group').attr('data-group-id');
        if (!id) return;
        const groups = getGroups();
        const collapsed = new Set(normalizeScopeTagCollapsedGroupList(settings.scopeTagCollapsedGroups, groups));
        if (collapsed.has(id)) collapsed.delete(id);
        else collapsed.add(id);
        settings.scopeTagCollapsedGroups = normalizeScopeTagCollapsedGroupList([...collapsed], groups);
        saveAndRender();
    }

    function toggleGroupTags(event) {
        event.preventDefault();
        event.stopPropagation();
        const id = $(this).attr('data-group-id');
        if (!id || $(this).prop('disabled')) return;
        const enabled = $(this).attr('data-enable') === 'true';
        const tags = assignKnownGroups(getTags(), getGroups());
        const changes = getScopeTagRows(tags).filter(row => row.groupId === id)
            .flatMap(row => row.members).filter(tag => tag.enabled !== enabled);
        if (!changes.length) return;
        for (const tag of changes) tag.enabled = enabled;
        persistScopeTags(tags);
    }

    function renameGroup() {
        const id = $(this).attr('data-group-id');
        const name = $(this).val().trim();
        const groups = getGroups();
        const group = groups.find(item => item.id === id);
        if (!group || !name) return;
        group.name = name;
        settings.scopeTagGroups = normalizeScopeTagGroupList(groups);
        saveSettingsDebounced();
        renderScopeTagGroupOptions(settings.scopeTagGroups);
    }

    function restoreEmptyGroupName() {
        if ($(this).val().trim()) return;
        const id = $(this).attr('data-group-id');
        const group = getGroups().find(item => item.id === id);
        if (group) $(this).val(group.name);
    }

    function moveGroup(id, offset) {
        const groups = getGroups();
        const index = groups.findIndex(group => group.id === id);
        const target = index + offset;
        if (index < 0 || target < 0 || target >= groups.length) return;
        [groups[index], groups[target]] = [groups[target], groups[index]];
        persistGroups(groups);
    }

    async function deleteGroup() {
        const id = $(this).attr('data-group-id');
        if (!id || id === DEFAULT_SCOPE_TAG_GROUP_ID) return;
        const group = getGroups().find(item => item.id === id);
        if (!group || !await confirmAction(`确定删除分组 "${group.name}" 吗？\n该分组内的标签会移至默认分组。`)) return;
        persistGroups(getGroups().filter(item => item.id !== id));
    }

    let confirming = false;
    async function setScopeTagMode() {
        if (confirming) return;
        const mode = $(this).data('mode') === 'cleanse-inside' ? 'cleanse-inside' : 'protect';
        const previous = settings.scopeTagMode;
        if (previous === mode) return;
        const selected = () => getScopeTagRows(getTags()).filter(row => row.enabled)
            .map(row => row.members.filter(tag => tag.enabled).map(tag => tag.startTag));
        const before = selected();
        if (before.length) {
            const consequence = mode === 'cleanse-inside'
                ? '切换后，原本受保护的标签内容将成为净化对象，标签外的文字会被跳过。'
                : '切换后，原本要净化的标签内容将受保护，标签外的文字将成为净化对象。';
            confirming = true;
            try {
                const accepted = await showRiskConfirmModal(`当前已启用 ${before.length} 项标签。\n${consequence}`,
                    { confirmLabel: '确认切换' });
                if (!accepted || !isCurrent() || previous !== settings.scopeTagMode
                    || JSON.stringify(before) !== JSON.stringify(selected())) return renderScopeTagsModal();
            } finally {
                confirming = false;
            }
        }
        settings.scopeTagMode = mode;
        saveAndRender();
    }

    function bind(type, selector, handler) {
        $(document).off(type, selector).on(type, selector, handler);
    }

    bind('click', '#blai-scope-group-add', addGroup);
    bind('click', '#blai-scope-restore', restoreBuiltins);
    bind('change', '#blai-purifier-popup #blai-ai-protect-comments', hideScopeInspection);
    bind('click', '#blai-scope-inspect', function() {
        if ($(this).attr('aria-expanded') === 'true') hideScopeInspection();
        else showScopeInspection();
    });
    bind('click', '#blai-scope-group-manage-open', () => {
        $('#blai-scope-tags-list').toggleClass('blai-is-group-manage-mode');
        renderScopeTagsModal();
    });
    bind('click', '.blai-clean-tag-group-header', toggleGroupCollapsed);
    bind('click', '.blai-clean-group-action', toggleGroupTags);
    bind('input', '.blai-clean-group-name-input', renameGroup);
    bind('blur', '.blai-clean-group-name-input', restoreEmptyGroupName);
    bind('keydown', '.blai-clean-group-name-input', function(event) {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        $(this).trigger('blur');
    });
    bind('click', '.blai-clean-group-move-up', function() { moveGroup($(this).attr('data-group-id'), -1); });
    bind('click', '.blai-clean-group-move-down', function() { moveGroup($(this).attr('data-group-id'), 1); });
    bind('click', '.blai-clean-group-delete', deleteGroup);
    bind('click', '#blai-scope-mode-protect, #blai-scope-mode-cleanse', setScopeTagMode);
    bind('click', '#blai-scope-tag-add-quick', saveQuickTag);
    bind('keydown', '#blai-scope-quick-input', saveQuickTag);
    bind('click', '#blai-scope-tag-reset', resetScopeTagEditor);
    bind('click', '#blai-scope-tag-save', saveEditor);
    bind('keydown', '#blai-scope-tag-input, #blai-scope-tag-second, #blai-scope-tag-label-input', event => {
        if (event.key !== 'Enter' || event.originalEvent?.isComposing) return;
        event.preventDefault();
        saveEditor();
    });
    bind('click', '.blai-clean-tag-copy, .blai-clean-tag-edit', editTag);
    bind('change', '.blai-clean-tag-toggle-input', toggleTag);
    bind('click', '.blai-clean-tag-delete', deleteTag);
}
