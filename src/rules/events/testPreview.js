/**
 * 子规则「匹配测试」的替换后预览：与命中高亮同框双视图。
 * 从 shared.js 拆出，避免该文件超过 600 行上限。
 *
 * 替换值走真实处理器 resolveProcessorReplacement（含 regex 的 $1/\n 展开），
 * 随机项按「命中序号 + seed」对替换项数取模固定，避免每次输入乱跳；
 * 点「换一组」只改 seed 再重绘。多命中时只渲染不重叠的匹配（与命中视图的合并口径一致）。
 */
import { resolveProcessorReplacement } from '../engine/patterns.js';
import { getSingleRuleReplacementValues } from '../view.js';

let regexTestView = 'match';
let replacementSeed = 0;
let lastState = { sample: '', matches: [], mode: 'simple' };
let testResizeBound = false;

/** 命中 / 替换后共用的右下角手柄：textarea 的原生手柄在替换后会被结果层盖住，
    所以统一用这一只。拖动只改 textarea 高度，结果层 inset:0 自然跟随，切视图不跳高。 */
function bindTestResizeHandle() {
    if (testResizeBound) return;
    const handle = document.getElementById('blai-regex-test-resize-handle');
    const input = document.getElementById('blai-regex-test-text');
    if (!handle || !input) return;
    testResizeBound = true;
    let resizing = false;
    let startY = 0;
    let startHeight = 0;

    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        resizing = true;
        startY = event.clientY;
        startHeight = input.offsetHeight;
        handle.classList.add('is-resizing');
    });
    // 监听 document 而不是手柄本身：手柄随高度增长会往下移动，
    // 指针捕获在某些宿主事件下会丢，靠 resizing 标志保证整段拖动都收得到。
    document.addEventListener('pointermove', (event) => {
        if (!resizing) return;
        const height = Math.max(88, startHeight + event.clientY - startY);
        input.style.height = `${Math.round(height)}px`;
    });
    const finishResize = () => {
        if (!resizing) return;
        resizing = false;
        handle.classList.remove('is-resizing');
    };
    document.addEventListener('pointerup', finishResize);
    document.addEventListener('pointercancel', finishResize);
    handle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const step = event.shiftKey ? 40 : 16;
        const height = Math.max(88, input.offsetHeight + (event.key === 'ArrowDown' ? step : -step));
        input.style.height = `${Math.round(height)}px`;
    });
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function buildReplacementText(sample, matches, mode, replacements) {
    if (!matches.length) return { html: '', replacedCount: 0, hasNoReplacement: false };
    if (!replacements.length) return { html: '', replacedCount: 0, hasNoReplacement: true };

    const drawable = matches.filter((m) => m.end > m.start).sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [];
    for (const match of drawable) {
        const last = merged[merged.length - 1];
        if (last && match.start <= last.end) last.end = Math.max(last.end, match.end);
        else merged.push({ ...match });
    }

    const kind = mode === 'regex' ? 'regex' : 'simple';
    let html = '';
    let cursor = 0;
    let replacedCount = 0;
    for (const match of merged) {
        html += escapeHtml(sample.slice(cursor, match.start));
        const original = sample.slice(match.start, match.end);
        const chosen = replacements[(replacedCount + replacementSeed) % replacements.length];
        // args 与 String.replace 回调参数同构（捕获组 + offset + input），由测试匹配处留存；
        // 合并区间可能吞掉后续命中，保留首个命中的捕获组用于 $1 展开。
        const args = Array.isArray(match.args) ? match.args : [];
        // 随机宏与替换项共用「命中序号 + seed」的确定性随机，避免每敲一个字宏值就乱跳；
        // 「换一组」改 seed 时宏值一起换，和替换项步调一致。
        const macroRandom = (() => {
            let call = 0;
            return () => ((replacedCount + replacementSeed + call++) * 0.6180339887) % 1;
        })();
        const replacement = String(resolveProcessorReplacement(
            { kind, replacements: [chosen] }, original, args, { random: macroRandom },
        ) ?? '');
        if (replacement === original) {
            html += escapeHtml(original);
        } else {
            html += '<del class="blai-regex-replace-del">' + escapeHtml(original) + '</del>'
                + '<ins class="blai-regex-replace-ins">' + escapeHtml(replacement) + '</ins>';
        }
        replacedCount += 1;
        cursor = match.end;
    }
    html += escapeHtml(sample.slice(cursor));
    if (html.endsWith('\n')) html += ' ';
    return { html, replacedCount, hasNoReplacement: false };
}

/** 应用当前视图：命中与替换后共用同一个多行文本框，只切换容器内的覆盖层。
    两个视图标签只要测试面板展开就常驻，不按「有没有命中」临时显隐；
    无命中时切换过去显示明确的空态，而不是悄悄退回命中视图。 */
function applyView() {
    const $panel = $('#blai-regex-test-panel');
    const $tabs = $('#blai-regex-test-tabs');
    const $inputWrap = $('#blai-regex-test-input-wrap');
    const $input = $('#blai-regex-test-text');
    const $overlay = $('#blai-regex-test-highlight');
    const $result = $('#blai-regex-test-result');
    bindTestResizeHandle();
    if (!$panel.length || $panel.prop('hidden')) return;
    $tabs.prop('hidden', false);
    const showReplace = regexTestView === 'replace';
    // 不再隐藏整个输入框：两个视图共用一个容器，容器尺寸恒定，切换不跳高度。
    $inputWrap.prop('hidden', false);
    $result.prop('hidden', !showReplace);
    // 命中底纹只属于命中视图；切回时按当前命中状态恢复。
    const hasMatches = $inputWrap.hasClass('has-matches')
        && lastState.matches.some((match) => match.end > match.start);
    $overlay.prop('hidden', showReplace || !hasMatches);
    // 替换视图里文本框被结果层盖住，撤掉键盘可达性，别让 Tab 落到看不见的输入框。
    $input.prop('readOnly', showReplace).attr('aria-hidden', showReplace ? 'true' : null);
    $tabs.find('[data-test-view]').each(function () {
        const active = this.dataset.testView === (showReplace ? 'replace' : 'match');
        $(this).toggleClass('is-active', active).attr('aria-pressed', String(active));
    });
    // 「换一组」只在替换视图、有命中、且替换项多于一项时有意义。
    const hasResult = lastState.matches.some((m) => m.end > m.start);
    const repCount = getSingleRuleReplacementValues(lastState.mode).length;
    $('#blai-regex-test-reroll').prop('hidden', !showReplace || !hasResult || repCount < 2);
}

function render() {
    const $result = $('#blai-regex-test-result');
    if (!$result.length) return;
    const { sample, matches, mode } = lastState;
    const built = buildReplacementText(sample, matches, mode, getSingleRuleReplacementValues(mode));
    if (built.hasNoReplacement) {
        $result.html('<span class="blai-regex-replace-hint">有命中但未填写替换内容——实际改写会删除这些命中项</span>');
    } else if (built.replacedCount) {
        $result.html(built.html);
    } else if (!String(sample ?? '').trim()) {
        $result.html('<span class="blai-regex-replace-hint">输入样本后显示替换预览</span>');
    } else if (!matches.length) {
        $result.html('<span class="blai-regex-replace-hint">未命中，暂无替换预览</span>');
    } else {
        $result.html('<span class="blai-regex-replace-hint">暂无替换预览</span>');
    }
    applyView();
}

/** 命中结果更新后调用：保存状态、重算替换预览并应用当前视图。 */
export function updateTestReplacement(sample, matches, mode) {
    lastState = { sample, matches, mode };
    render();
}

/** 清空测试区时重置视图与 seed。 */
export function resetTestReplacement() {
    lastState = { sample: '', matches: [], mode: 'simple' };
    regexTestView = 'match';
    replacementSeed = 0;
    $('#blai-regex-test-text').css('height', '');
    applyView();
}

export function setTestReplacementView(view) {
    regexTestView = view === 'replace' ? 'replace' : 'match';
    applyView();
}

export function rerollTestReplacement() {
    replacementSeed += 1;
    render();
}
