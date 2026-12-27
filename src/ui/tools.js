// Settings page hints are projections only. Do not request a model, inspect scripts or open a database.
import { getAiConfigIssue, getSettings } from '../aiRewrite/task.js';
import { isLukerHost } from '../integrations/luker.js';
import { isShujukuRealtimeAvailable } from '../shujuku/realtime.js';
import { bindInlineHelp, renderInlineHelpButton } from './inlineHelp.js';

export function bindToolsHelp() {
    for (const [name, label] of [
        ['save', '保存范围'], ['binding', '规则集自动切换'], ['composer', 'AI 改写按钮'],
        ['retention', '改动明细保留数量'], ['shujuku', 'Shujuku 自动净化'], ['legacy', '旧版脚本清理'],
    ]) {
        const id = 'blai-tools-' + name + '-help';
        const slot = document.getElementById(id + '-slot');
        if (slot) slot.innerHTML = renderInlineHelpButton(id, label);
        bindInlineHelp(id);
    }
}

export function refreshToolsAvailability() {
    const legacy = document.getElementById('blai-tools-legacy');
    if (legacy) legacy.hidden = isLukerHost();
    const settings = getSettings();
    const notice = document.getElementById('blai-tools-composer-issue');
    if (notice) {
        const issue = settings.showComposerAiRewriteButton ? getAiConfigIssue(settings.aiRewrite) : null;
        const helper = issue?.code === 'tavern-helper-unavailable';
        notice.textContent = !issue ? '' : helper ? '请启用或更新酒馆助手'
            : issue.code === 'disabled' ? 'AI 改写尚未启用' : '请检查 AI 连接和请求配置';
        notice.hidden = !issue;
        document.getElementById('blai-tools-composer-link').hidden = !issue || helper;
    }
    const state = document.getElementById('blai-tools-shujuku-state');
    if (state) {
        const available = isShujukuRealtimeAvailable();
        state.textContent = available ? '已检测到 Shujuku' : settings.shujukuAutoProgramRewriteEnabled
            ? '已开启，等待 Shujuku 就绪' : '暂未检测到 Shujuku';
        document.getElementById('blai-tools-shujuku-refresh').hidden = available;
    }
}
