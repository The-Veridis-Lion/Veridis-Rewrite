/** view 的分块：panels。实现按依赖拓扑拆分，对外接口从同名 barrel 导出。 */
import { rulesUiState, captureEditGroupBaseline, captureSubruleFormBaseline } from '../state.js';
import { getFadeDuration } from '../../ui/motion.js';
import { safeHtml } from '../../ui/html.js';
import { moveBoundaryAttr } from '../../ui/menuBoundary.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { formatReplacementPreview, getRewriteMode, getRuleSourcePreviewText, syncRuleEditFilterUi, clearRuleSearchEditFlow } from './search.js';
import { setSingleRuleReplacementEditor } from './modal.js';
import { closeSubruleModeSheet } from './mode-sheet.js';
import { refreshAutoColorScheme } from '../../ui/theme.js';

export function renderSubrulesToModal() {
    const container = $('#blai-edit-subrules-container');
    if (!container.length) return;
    // 筛选只影响展示，不改变 currentEditingSubrules 的真实顺序与保存内容。
    syncRuleEditFilterUi();
    if (rulesUiState.currentEditingSubrules.length === 0) {
        container.html('<div class="blai-subrule-empty">这个分组还没有规则。点击「新增规则」开始添加。</div>');
        return;
    }

    const activeFilter = rulesUiState.currentEditingFilter || 'all';
    const { extension_settings } = getAppContext();
    const moveCollapsed = extension_settings[extensionName]?.subruleMoveActionsCollapsed !== false;
    const visibleSubrules = rulesUiState.currentEditingSubrules
        .map((sub, index) => ({ sub, index }))
        .filter(({ sub }) => {
            if (activeFilter === 'all') return true;
            if (activeFilter === 'enabled') return sub.enabled !== false;
            if (activeFilter === 'disabled') return sub.enabled === false;
            return getRewriteMode(sub) === activeFilter;
        });

    if (visibleSubrules.length === 0) {
        const emptyHints = {
            ai: '这个分组没有 AI 改写的规则。',
            program: '这个分组没有程序改写的规则。',
            enabled: '这个分组没有已启用的规则。',
            disabled: '这个分组没有未启用的规则。',
        };
        const emptyHint = emptyHints[activeFilter] || '这个分组没有符合筛选条件的规则。';
        container.html(`<div class="blai-subrule-empty">${emptyHint}</div>`);
        return;
    }

    const html = visibleSubrules.map(({ sub, index: i }) => {
        const mode = sub.mode || 'text';
        const remark = sub.remark ? sub.remark.trim() : '';
        const subEnabled = sub.enabled !== false;
        const checkedAttr = subEnabled ? 'checked' : '';
        const total = rulesUiState.currentEditingSubrules.length;
        // 下拉菜单里首项不显示上移、末项不显示下移；外显按钮仍保留灰显语义。
        const moveUpButtonAttr = moveBoundaryAttr(i, total, 'up', { mode: 'button' });
        const moveDownButtonAttr = moveBoundaryAttr(i, total, 'down', { mode: 'button' });
        const moveUpMenuAttr = moveBoundaryAttr(i, total, 'up');
        const moveDownMenuAttr = moveBoundaryAttr(i, total, 'down');
        // 上移/下移只在「全部」筛选下可用：筛选后列表是子集，按原始下标移动会挪到看不见的位置。
        // 偏好选择「收进菜单」时只留在省略号里，否则在条目顶栏外显。
        const moveVisible = activeFilter === 'all';
        const moveInlineHidden = moveCollapsed || !moveVisible ? ' hidden' : '';
        const moveMenuHidden = !moveCollapsed || !moveVisible ? ' hidden' : '';

        const badgeText = mode === 'regex' ? '正则' : mode === 'simple' ? '简易' : '文本';
        const badgeMode = mode === 'regex' ? 'regex' : mode === 'simple' ? 'simple' : 'text';
        const badgeHTML = `<span class="blai-mapping-badge" data-blai-mode="${badgeMode}">${badgeText}</span>`;

        const tPreview = getRuleSourcePreviewText(sub);
        const rPreview = formatReplacementPreview(sub.replacements || [], mode);
        const rewriteBadge = getRewriteMode(sub) === 'ai'
            ? '<span class="blai-mapping-badge">AI 改写</span>'
            : '';

        let remarkHTML = '';
        if (remark) {
            remarkHTML = `
                <div class="blai-subrule-remark">
                    <i class="blai-ico blai-ico-info" aria-hidden="true"></i><span class="blai-subrule-remark-text">${safeHtml(remark)}</span>
                </div>
            `;
        }

        return `
            <div class="blai-subrule-card ${subEnabled ? '' : 'blai-is-disabled'}">
                <div class="blai-subrule-header">
                    <div class="blai-subrule-badges">
                        <label class="blai-checkbox-label blai-subrule-enable-label" title="${subEnabled ? '停用这条规则' : '启用这条规则'}">
                            <input type="checkbox" class="blai-subrule-toggle" data-index="${i}" ${checkedAttr}>
                            <span class="blai-custom-checkbox"></span>
                        </label>
                        ${badgeHTML}
                        ${rewriteBadge}
                    </div>
                    <div class="blai-subrule-actions">
                        <button class="blai-subrule-move-btn blai-subrule-action-btn" type="button" data-subrule-action="up" data-index="${i}" title="上移" aria-label="上移"${moveUpButtonAttr}${moveInlineHidden}><i class="blai-ico blai-ico-arrow-up" aria-hidden="true"></i></button>
                        <button class="blai-subrule-move-btn blai-subrule-action-btn" type="button" data-subrule-action="down" data-index="${i}" title="下移" aria-label="下移"${moveDownButtonAttr}${moveInlineHidden}><i class="blai-ico blai-ico-arrow-down" aria-hidden="true"></i></button>
                        <button class="blai-edit-subrule-btn blai-subrule-action-btn" type="button" data-index="${i}" title="编辑规则" aria-label="编辑规则"><i class="blai-ico blai-ico-pencil" aria-hidden="true"></i></button>
                        <div class="blai-subrule-menu-wrap">
                            <button class="blai-subrule-menu-toggle blai-subrule-action-btn" type="button" data-index="${i}" title="更多操作" aria-label="更多操作" aria-haspopup="true" aria-expanded="false"><i class="blai-ico blai-ico-ellipsis-vertical" aria-hidden="true"></i></button>
                            <div class="blai-subrule-menu" data-index="${i}" hidden>
                                <button type="button" class="blai-subrule-menu-item" data-subrule-action="up" data-index="${i}"${moveUpMenuAttr}${moveMenuHidden}><i class="blai-ico blai-ico-arrow-up" aria-hidden="true"></i>上移</button>
                                <button type="button" class="blai-subrule-menu-item" data-subrule-action="down" data-index="${i}"${moveDownMenuAttr}${moveMenuHidden}><i class="blai-ico blai-ico-arrow-down" aria-hidden="true"></i>下移</button>
                                <button type="button" class="blai-subrule-menu-item" data-subrule-action="copy" data-index="${i}"><i class="blai-ico blai-ico-copy" aria-hidden="true"></i>复制</button>
                                <button type="button" class="blai-subrule-menu-item" data-subrule-action="transfer" data-index="${i}"><i class="blai-ico blai-ico-corner-up-right" aria-hidden="true"></i><span aria-hidden="true">移动</span><span class="blai-visually-hidden">移至其他规则分组</span></button>
                                <button type="button" class="blai-subrule-menu-item" data-subrule-action="remark" data-index="${i}"><i class="blai-ico blai-ico-message-circle-more" aria-hidden="true"></i>备注</button>
                                <button type="button" class="blai-subrule-menu-item blai-subrule-menu-item--danger" data-subrule-action="delete" data-index="${i}"><i class="blai-ico blai-ico-trash-2" aria-hidden="true"></i>删除</button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="blai-subrule-preview">
                    <span class="blai-subrule-preview-source">${tPreview}</span>
                    <i class="blai-ico blai-ico-arrow-right" aria-hidden="true"></i>
                    <span class="blai-subrule-preview-replacement">${rPreview}</span>
                </div>
                ${remarkHTML}
            </div>
        `;
    }).join('');

    container.html(html);
}

export function openSingleRuleModal(index, options = {}) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName] || {};
    closeSubruleModeSheet();
    // 宿主酒馆主题可能中途切换；打开编辑弹窗（语法高亮唯一使用场景）时重算 auto 明暗表。
    refreshAutoColorScheme();
    rulesUiState.currentSubruleEditIndex = index;
    let mode = 'simple';
    let tStr = '';
    let replacements = [];
    let remark = '';
    let rewriteMode = 'program';
    let aiPromptTemplate = '';

    if (index >= 0 && rulesUiState.currentEditingSubrules[index]) {
        const sub = rulesUiState.currentEditingSubrules[index];
        mode = sub.mode || 'simple';
        tStr = (sub.targets || []).join(mode === 'text' ? ', ' : '\n');
        replacements = Array.isArray(sub.replacements) ? sub.replacements : [];
        remark = sub.remark || '';
        rewriteMode = getRewriteMode(sub);
        aiPromptTemplate = String(sub.aiPromptTemplate || '');
    } else {
        // 新建条目固定从「简易组合」开始，不记忆上次选择；编辑已有条目仍用条目自身模式。
        mode = 'simple';
    }

    $('#blai-modal-sub-mode').val(mode).data('current-mode', mode);
    $('#blai-modal-sub-rewrite-mode').val(rewriteMode);
    $('#blai-modal-sub-target').val(tStr);
    setSingleRuleReplacementEditor(mode, replacements);
    $('#blai-modal-sub-remark').val(remark);
    $('#blai-modal-sub-ai-prompt').val(aiPromptTemplate);

    // 测试区文本不缓存：每次打开都从空开始；展开状态沿用上次选择。
    $('#blai-regex-test-text').val('').prop('readOnly', false).removeAttr('aria-hidden');
    $('#blai-regex-test-highlight').empty().prop('hidden', true);
    $('#blai-regex-test-result').empty().prop('hidden', true);
    $('#blai-regex-test-stat').empty().prop('hidden', true).removeClass('is-hit is-error');
    $('#blai-regex-test-input-wrap').removeClass('has-matches');
    const testOpen = settings.subruleTestPanelOpen === true;
    $('#blai-regex-test-panel').prop('hidden', !testOpen);
    $('#blai-regex-test-toggle').attr('aria-expanded', testOpen ? 'true' : 'false').toggleClass('is-open', testOpen);

    $('#blai-modal-sub-mode').trigger('change');
    $('#blai-modal-sub-rewrite-mode').trigger('change');
    // 表单全部就位后再记录基线；后续叉号据此判断是否有改动需要提醒。
    captureSubruleFormBaseline();
    if (options.hideEditModal === true) $('#blai-rule-edit-modal').hide();
    $('#blai-subrule-edit-modal').css('display', 'flex').hide().fadeIn(getFadeDuration('in'));
}

export function openEditModal(index = -1, options = {}) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const { source = 'main', returnMode = 'group', subRuleIndex = -1 } = options;
    rulesUiState.currentEditingIndex = index;
    if (source === 'search') {
        rulesUiState.searchEditFlow.active = true;
        rulesUiState.searchEditFlow.returnMode = returnMode;
        rulesUiState.searchEditFlow.ruleIndex = index;
        rulesUiState.searchEditFlow.subRuleIndex = subRuleIndex;
    } else {
        clearRuleSearchEditFlow();
    }
    const modal = $('#blai-rule-edit-modal');

    if (index === -1) {
        $('#blai-edit-modal-title').text('新建分组');
        $('#blai-edit-name').val('');
        rulesUiState.currentEditingSubrules = [{ targets: [], replacements: [], mode: 'simple', enabled: true, isEditing: false }];
    } else {
        const rule = settings.rules[index];
        $('#blai-edit-modal-title').text('编辑分组');
        $('#blai-edit-name').val(rule.name || '');
        rulesUiState.currentEditingSubrules = JSON.parse(JSON.stringify(rule.subRules || []));
        rulesUiState.currentEditingSubrules.forEach((sub) => {
            if (sub.enabled === undefined) sub.enabled = true;
            sub.isEditing = false;
        });
    }

    rulesUiState.currentEditingFilter = 'all';
    syncRuleEditFilterUi();
    renderSubrulesToModal();
    // 名称与规则都已就位，记录基线供关闭前判断是否有未保存改动。
    captureEditGroupBaseline();
    modal.css('display', 'flex');
    const body = modal.find('.blai-edit-modal-body').get(0);
    if (body) body.scrollTop = 0;
}

