/** 编辑规则顶栏的胶囊 + 顶部下拉语法模式面板。select 仍是唯一数据源，本模块只做投影与交互。 */
import { safeHtml } from '../../ui/html.js';

const SHEET_ID = 'blai-modal-sub-mode-sheet';
const BODY_LOCK_CLASS = 'blai-mode-sheet-open';
let ready = false;

function escapeText(value) {
    return safeHtml(String(value ?? '').trim());
}

/** 选项说明由调用方传入（与表单占位文案同一份映射），不在视图里复制一份。 */
export function setupSubruleModeSheet(modeHints = {}) {
    if (ready) return;
    const select = document.getElementById('blai-modal-sub-mode');
    const sheet = document.getElementById(SHEET_ID);
    const options = document.getElementById('blai-modal-sub-mode-options');
    const pill = document.getElementById('blai-modal-sub-mode-pill');
    const scrim = document.getElementById('blai-modal-sub-mode-scrim');
    if (!select || !sheet || !options || !pill || !scrim) return;
    ready = true;

    const rows = [...select.options].map((option) => {
        const value = String(option.value || 'simple');
        const icon = String(option.getAttribute('data-blai-icon') || '');
        const iconHtml = /^blai-ico-[\w-]+$/.test(icon) ? `<i class="blai-ico ${icon}" aria-hidden="true"></i>` : '';
        const hint = escapeText(modeHints[value]?.hint || '');
        const tagMode = value === 'regex' ? 'regex' : value === 'simple' ? 'simple' : 'text';
        return `<button type="button" class="blai-mode-sheet-option" role="option" data-mode="${escapeText(value)}" data-blai-mode="${tagMode}" aria-pressed="false">
            <span class="blai-mode-sheet-option-title">${iconHtml}<span>${escapeText(option.textContent)}</span></span>
            <span class="blai-mode-sheet-option-desc">${hint}</span>
        </button>`;
    });
    options.innerHTML = rows.join('');

    $(document).off('click.blaiModeSheetPill', '#blai-modal-sub-mode-pill').on('click.blaiModeSheetPill', '#blai-modal-sub-mode-pill', () => {
        if (sheet.classList.contains('is-open')) closeSubruleModeSheet();
        else openSubruleModeSheet();
    });
    $(document).off('click.blaiModeSheetScrim', '#blai-modal-sub-mode-scrim').on('click.blaiModeSheetScrim', '#blai-modal-sub-mode-scrim', () => closeSubruleModeSheet());
    $(document).off('click.blaiModeSheetOption', '#blai-modal-sub-mode-options .blai-mode-sheet-option').on('click.blaiModeSheetOption', '#blai-modal-sub-mode-options .blai-mode-sheet-option', function () {
        const mode = String($(this).attr('data-mode') || 'simple');
        if (select.value !== mode) $(select).val(mode).trigger('change');
        else syncSubruleModeSheetUi();
        closeSubruleModeSheet();
    });
    select.addEventListener('change', syncSubruleModeSheetUi);
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !sheet.classList.contains('is-open')) return;
        event.preventDefault();
        event.stopPropagation();
        closeSubruleModeSheet();
    }, true);

    syncSubruleModeSheetUi();
}

export function syncSubruleModeSheetUi() {
    if (!ready) return;
    const select = document.getElementById('blai-modal-sub-mode');
    const options = document.getElementById('blai-modal-sub-mode-options');
    if (!select || !options) return;
    const current = String(select.value || 'simple');
    const selected = [...select.options].find((option) => option.value === current);
    const label = document.getElementById('blai-modal-sub-mode-label');
    if (label) label.textContent = String(selected?.textContent || '').trim();
    const tagMode = current === 'regex' ? 'regex' : current === 'simple' ? 'simple' : 'text';
    const pill = document.getElementById('blai-modal-sub-mode-pill');
    if (pill) pill.setAttribute('data-blai-mode', tagMode);
    options.querySelectorAll('.blai-mode-sheet-option').forEach((button) => {
        const active = button.getAttribute('data-mode') === current;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

export function openSubruleModeSheet() {
    const sheet = document.getElementById(SHEET_ID);
    const pill = document.getElementById('blai-modal-sub-mode-pill');
    if (!sheet || sheet.classList.contains('is-open')) return;
    syncSubruleModeSheetUi();
    sheet.classList.add('is-open');
    sheet.setAttribute('aria-hidden', 'false');
    pill?.setAttribute('aria-expanded', 'true');
    document.body.classList.add(BODY_LOCK_CLASS);
}

export function closeSubruleModeSheet() {
    const sheet = document.getElementById(SHEET_ID);
    const pill = document.getElementById('blai-modal-sub-mode-pill');
    if (!sheet) return;
    sheet.classList.remove('is-open');
    sheet.setAttribute('aria-hidden', 'true');
    pill?.setAttribute('aria-expanded', 'false');
    document.body.classList.remove(BODY_LOCK_CLASS);
}
