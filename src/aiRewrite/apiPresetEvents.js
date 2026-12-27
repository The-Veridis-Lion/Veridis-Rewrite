/** Owns selection, save, rename and deletion of connection presets. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { confirmAction, showToast } from '../ui/notifications.js';
import { isActiveAiApiPresetDirty, normalizeAiApiPresetEntry, syncAiApiPresetLabel } from './apiPresets.js';

export function syncAiApiPresetSelect(aiSettings) {
    const $select = $('#blai-ai-api-preset');
    if (!$select.length) return;
    const activeName = String(aiSettings.activeApiPreset || '');
    const presetNames = Object.keys(aiSettings.apiPresets || {});
    const fragment = document.createDocumentFragment();
    const placeholder = new Option(presetNames.length > 0 ? '请选择 API 预设' : '暂无 API 预设', '');
    placeholder.disabled = true;
    fragment.appendChild(placeholder);
    presetNames.forEach(name => fragment.appendChild(new Option(name, name)));
    $select.empty().append(fragment).val(activeName);
    syncAiApiPresetLabel(aiSettings);
    $('#blai-ai-api-preset-edit, #blai-ai-api-preset-delete').prop('disabled', !activeName);
}

export function bindAiApiPresetEvents(onApplied) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];

    function savePresetList(aiSettings, activeName, message) {
        aiSettings.activeApiPreset = activeName;
        saveSettingsDebounced();
        syncAiApiPresetSelect(aiSettings);
        showToast(message);
    }

    async function confirmPresetChange(aiSettings, name, message) {
        const activeName = aiSettings.activeApiPreset;
        const target = aiSettings.apiPresets[name];
        if (!await confirmAction(message)) return false;
        return settings.aiRewrite === aiSettings
            && aiSettings.activeApiPreset === activeName
            && aiSettings.apiPresets[name] === target;
    }

    async function saveCurrentAiApiPreset({ forceNew = false } = {}) {
        const aiSettings = settings.aiRewrite;
        let name = forceNew ? '' : String(aiSettings.activeApiPreset || '');
        if (!name) {
            const enteredName = prompt('输入 API 预设名称：');
            if (enteredName === null) return;
            name = String(enteredName || '').trim();
            if (!name) {
                showToast('API 预设名称不能为空');
                return;
            }
            if (Object.prototype.hasOwnProperty.call(aiSettings.apiPresets, name)
                && !await confirmPresetChange(aiSettings, name, `API 预设“${name}”已存在，是否覆盖？`)) return;
        }
        aiSettings.apiPresets[name] = normalizeAiApiPresetEntry(aiSettings);
        savePresetList(aiSettings, name, `API 预设已保存：${name}`);
    }

    function renameActiveAiApiPreset() {
        const aiSettings = settings.aiRewrite;
        const activeName = String(aiSettings.activeApiPreset || '');
        if (!activeName) return;
        const enteredName = prompt('输入新的 API 预设名称：', activeName);
        if (enteredName === null) return;
        const nextName = String(enteredName || '').trim();
        if (!nextName) {
            showToast('API 预设名称不能为空');
            return;
        }
        if (nextName === activeName) return;
        if (Object.prototype.hasOwnProperty.call(aiSettings.apiPresets, nextName)) {
            showToast(`API 预设“${nextName}”已存在`);
            return;
        }
        aiSettings.apiPresets[nextName] = aiSettings.apiPresets[activeName];
        delete aiSettings.apiPresets[activeName];
        savePresetList(aiSettings, nextName, `API 预设已重命名：${nextName}`);
    }

    $(document).off('change', '#blai-ai-api-preset').on('change', '#blai-ai-api-preset', async function() {
        const aiSettings = settings.aiRewrite;
        const nextName = String($(this).val() || '');
        const preset = aiSettings.apiPresets[nextName];
        if (!preset || nextName === aiSettings.activeApiPreset) {
            $(this).val(aiSettings.activeApiPreset);
            return;
        }
        if (isActiveAiApiPresetDirty(aiSettings) || (!aiSettings.activeApiPreset && aiSettings.apiKey)) {
            $(this).val(aiSettings.activeApiPreset);
            const label = aiSettings.activeApiPreset ? `API 预设“${aiSettings.activeApiPreset}”` : '当前 API 连接';
            if (!await confirmPresetChange(aiSettings, nextName, `${label}有未保存修改，是否放弃并切换？`)) return;
        }
        Object.assign(aiSettings, normalizeAiApiPresetEntry(preset), { activeApiPreset: nextName });
        saveSettingsDebounced();
        onApplied();
    });

    $(document).off('click', '#blai-ai-api-preset-edit').on('click', '#blai-ai-api-preset-edit', function(e) {
        e.preventDefault();
        renameActiveAiApiPreset();
    });

    $(document).off('click', '#blai-ai-api-preset-new').on('click', '#blai-ai-api-preset-new', function(e) {
        e.preventDefault();
        return saveCurrentAiApiPreset({ forceNew: true });
    });

    $(document).off('click', '#blai-ai-api-preset-save').on('click', '#blai-ai-api-preset-save', function(e) {
        e.preventDefault();
        return saveCurrentAiApiPreset();
    });

    $(document).off('click', '#blai-ai-api-preset-delete').on('click', '#blai-ai-api-preset-delete', async function(e) {
        e.preventDefault();
        const aiSettings = settings.aiRewrite;
        const name = String(aiSettings.activeApiPreset || '');
        if (!name || !aiSettings.apiPresets?.[name]) return;
        if (!await confirmPresetChange(aiSettings, name, `确定删除 API 预设“${name}”吗？当前连接及密钥仍会保留，如需移除请另行清空。`)) return;
        delete aiSettings.apiPresets[name];
        savePresetList(aiSettings, '', `已删除 API 预设：${name}`);
    });
}
