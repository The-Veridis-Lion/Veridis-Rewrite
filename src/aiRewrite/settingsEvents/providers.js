import { aiProviders, findProvider } from '../providers.js';
import { hasPendingProfileChanges, normalizeApiProfile, setIndependentMode } from '../apiProfiles.js';
import { syncNativeSelect } from '../../ui/nativeSelectMenu.js';
import { showPromptModal, showToast } from '../../ui/notifications.js';

export function syncProviderControls(ai) {
    const select = document.getElementById('blai-ai-provider');
    if (!select) return;
    if (!select.options.length) {
        select.append(new Option('自定义（兼容接口）', 'custom'),
            ...aiProviders.map(site => new Option(site.label, site.id)));
    }
    const provider = ai.provider || 'custom';
    const site = findProvider(provider);
    if (select.value !== provider) {
        select.value = provider;
        syncNativeSelect(select);
    }
    $('#blai-ai-base-url').prop('readOnly', provider !== 'custom');
    $('#blai-ai-site-label').text(site?.id === 'anthropic' ? 'Base URL · 请手动填写模型 ID' : 'Base URL');
    $('#blai-ai-thinking-field').prop('hidden', !site?.thinking).toggle(!!site?.thinking);
    const thinking = document.getElementById('blai-ai-provider-thinking');
    if (thinking.value !== (ai.providerThinking || 'default')) {
        thinking.value = ai.providerThinking || 'default';
        syncNativeSelect(thinking);
    }
    const separate = ai.independentApiPreset === true;
    $('#blai-ai-independent').prop('checked', separate);
    document.querySelectorAll('[data-blai-ai-independent-mode]').forEach((button) => {
        const pressed = (button.dataset.blaiAiIndependentMode === 'independent') === separate;
        button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    });
    const title = separate ? '预设提示词' : '全局提示词';
    $('#blai-ai-prompt-title, #blai-ai-modal-prompt-title').text(title);
    $('#blai-ai-prompt-help, #blai-ai-modal-prompt-help').text(separate ? '随当前规则预设保存和切换，与每条规则的提示词合并。' : '对所有规则生效，与规则提示词合并。');
    $('#blai-ai-prompt').attr('aria-label', title);
    $('#blai-ai-prompt-expand').attr({ title: '展开编辑' + title, 'aria-label': '展开编辑' + title });
}

export function initProviderControls({ settings, ensureAiRewriteSettings, saveSettingsDebounced, syncAiRewriteSettingsUI, applyAiApiPreset, updateAiRewriteSetting }) {
    const bind = (selector, handler) => $(document).off('change', selector).on('change', selector, handler);
    // 分段按钮只负责驱动既有复选框，校验与保存逻辑仍集中在 #blai-ai-independent 的 change 处理器。
    $(document)
        .off('click.blaiAiPresetMode', '[data-blai-ai-independent-mode]')
        .on('click.blaiAiPresetMode', '[data-blai-ai-independent-mode]', function() {
            const checkbox = document.getElementById('blai-ai-independent');
            if (!checkbox) return;
            const next = this.dataset.blaiAiIndependentMode === 'independent';
            if (checkbox.checked === next) return;
            checkbox.checked = next;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        });
    bind('#blai-ai-provider', async function() {
        const ai = ensureAiRewriteSettings();
        const requested = this.value;
        if (requested === (ai.provider || 'custom')) return;
        const site = findProvider(requested);
        syncProviderControls(ai);
        if (!site && requested !== 'custom') return;
        // 未命名的旧配置不能被新站点覆盖，也不能自动存成带密钥的新预设。
        const unsaved = ai.activeApiPreset ? hasPendingProfileChanges(ai)
            : JSON.stringify(normalizeApiProfile(ai)) !== JSON.stringify(normalizeApiProfile());
        if (unsaved) {
            showToast('请先点击 API 预设旁的保存按钮，保留当前配置后再新建连接。', undefined, 'warning');
            return;
        }
        const label = site?.label || '自定义';
        let name = label;
        for (let i = 2; Object.hasOwn(ai.apiPresets, name); i++) name = label + ' ' + i;
        const input = await showPromptModal('新建「' + label + '」API 预设，密钥、模型和附加参数需单独填写。请输入名称。', name, { okText: '新建' });
        if (input === null) return;
        name = input.trim();
        const current = ensureAiRewriteSettings();
        if (!name || name === '__proto__' || Object.hasOwn(current.apiPresets, name)) {
            showToast('请输入未使用的 API 预设名称。', undefined, 'warning');
            return;
        }
        current.apiPresets[name] = normalizeApiProfile(site ? { provider: site.id, baseUrl: site.baseUrl } : {});
        applyAiApiPreset(name);
    });
    bind('#blai-ai-provider-thinking', function() {
        updateAiRewriteSetting('providerThinking', this.value, { markRulesDirty: false });
    });
    bind('#blai-ai-independent', function() {
        const ai = ensureAiRewriteSettings();
        if (hasPendingProfileChanges(ai)) {
            this.checked = ai.independentApiPreset === true;
            showToast('请先保存当前 API 预设的修改，再切换独立模式。', undefined, 'warning');
            return;
        }
        setIndependentMode(settings, this.checked);
        saveSettingsDebounced();
        syncAiRewriteSettingsUI();
    });
}
