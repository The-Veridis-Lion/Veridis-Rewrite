/** 分组排序弹窗视图：单列清单行渲染与开合；草稿数组由事件层持有，保存才落盘。 */
import { safeHtml } from '../../ui/html.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { rulesUiState } from '../state.js';

const MODAL_ID = 'blai-group-sort-modal';

function modalElement() {
    return document.getElementById(MODAL_ID);
}

export function isGroupSortModalOpen() {
    const modal = modalElement();
    return !!modal && modal.classList.contains('blai-is-open');
}

export function renderGroupSortModal() {
    const list = document.getElementById('blai-group-sort-list');
    const draft = rulesUiState.groupSortDraft;
    if (!list || !Array.isArray(draft)) return;

    const { extension_settings } = getAppContext();
    const rules = extension_settings[extensionName]?.rules || [];
    const last = draft.length - 1;
    const rows = draft.map((entry, row) => {
        const rule = rules[entry.index];
        const name = safeHtml(String(rule?.name || '')) || `未命名分组 ${entry.index + 1}`;
        const checked = entry.enabled ? 'checked' : '';
        const upDisabled = row === 0 ? 'disabled' : '';
        const downDisabled = row === last ? 'disabled' : '';
        return `
            <div class="blai-group-sort-row" role="listitem" data-row="${row}">
                <span class="blai-group-sort-handle" data-sort-handle title="按住拖动排序" aria-label="拖动 ${name} 调整顺序"><i class="blai-ico blai-ico-grip-vertical" aria-hidden="true"></i></span>
                <span class="blai-group-sort-index" aria-hidden="true">${String(row + 1).padStart(2, '0')}</span>
                <span class="blai-group-sort-name" title="${name}">${name}</span>
                <label class="blai-ai-switch blai-group-sort-switch" title="启用或停用此分组">
                    <input type="checkbox" class="blai-group-sort-toggle" data-row="${row}" ${checked}>
                    <span class="blai-ai-switch-track" aria-hidden="true"></span>
                    <span class="blai-visually-hidden">${entry.enabled ? '停用' : '启用'} ${name}</span>
                </label>
                <span class="blai-group-sort-moves">
                    <button type="button" class="blai-group-sort-move" data-sort-move="up" data-row="${row}" title="上移" aria-label="上移 ${name}" ${upDisabled}><i class="blai-ico blai-ico-arrow-up" aria-hidden="true"></i></button>
                    <button type="button" class="blai-group-sort-move" data-sort-move="down" data-row="${row}" title="下移" aria-label="下移 ${name}" ${downDisabled}><i class="blai-ico blai-ico-arrow-down" aria-hidden="true"></i></button>
                </span>
            </div>`;
    }).join('');
    list.innerHTML = rows || '<div class="blai-group-sort-empty">当前没有可排序的分组</div>';
    list.scrollTop = 0;
}

export function openGroupSortModal() {
    const modal = modalElement();
    if (!modal) return;
    renderGroupSortModal();
    modal.classList.add('blai-is-open');
    modal.setAttribute('aria-hidden', 'false');
}

export function closeGroupSortModal() {
    const modal = modalElement();
    if (!modal) return;
    modal.classList.remove('blai-is-open');
    modal.setAttribute('aria-hidden', 'true');
}
