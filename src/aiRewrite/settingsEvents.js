/**
 * 负责 AI 提供方/设置以及 AI 通信监控的 UI 绑定。
 */
import { createAiSettingsCore } from './settingsEvents/core.js';
import { bindAiSettingHandlers } from './settingsEvents/bindings.js';
import { bindAiPromptGuide } from './promptGuide.js';

export function bindAiSettingsEvents() {
    const core = createAiSettingsCore();
    bindAiSettingHandlers(core);
    bindAiPromptGuide();
    return core;
}
