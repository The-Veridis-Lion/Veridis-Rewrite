// 只涉及规则/输入语义；不涉及执行或持久化。

export function normalizeRuleActivationWarning(value = '') {
    return String(value ?? '').trim();
}

export function getRuleActivationWarning(rule) {
    return normalizeRuleActivationWarning(rule?.activationWarning);
}

export function isRuleActivationWarningEnabled(rule) {
    return getRuleActivationWarning(rule) !== '' && rule?.activationWarningEnabled === true;
}

export function normalizeRuleActivationSafety(rule, options = {}) {
    const next = rule && typeof rule === 'object' && !Array.isArray(rule)
        ? { ...rule }
        : {};
    const activationWarning = getRuleActivationWarning(next);
    const activationWarningEnabled = activationWarning !== '' && next.activationWarningEnabled === true;

    if (activationWarning) {
        next.activationWarning = activationWarning;
        next.activationWarningEnabled = activationWarningEnabled;
        if (activationWarningEnabled && (options.resetRiskyEnabled === true || next.enabled === undefined)) {
            next.enabled = false;
        } else if (next.enabled === undefined) {
            next.enabled = true;
        }
    } else {
        delete next.activationWarning;
        delete next.activationWarningEnabled;
        if (next.enabled === undefined) next.enabled = true;
    }

    return next;
}

export function buildRuleActivationConfirmMessage(rules) {
    return [...new Set(
        (Array.isArray(rules) ? rules : [rules])
            .filter(isRuleActivationWarningEnabled)
            .map(getRuleActivationWarning)
            .filter(Boolean)
    )].join('\n\n');
}

/**
 * 普通文本的分隔符只有一种：半角逗号 + 一个空格（", "）。
 * 中文逗号、顿号、换行、逗号两侧缺失或多余的空白，保存时一律静默修复成这一种形式。
 * 引号（英文 / 中文单双引号）是正文的一部分，按原样保留，不再替换成空格。
 * 同时供输入框回写与数组解析使用，保证界面和落盘的分隔写法一致。
 */
export function normalizeTextSeparatorText(text) {
    if (!text) return '';
    return String(text)
        .replace(/\r?\n/g, ',')
        .replace(/[，、]/g, ',')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(', ');
}

// options 保留兼容：旧调用点传 isTarget，现在 target / 替换项统一按各自语法分隔并过滤空项。
export function parseInputToWords(text, mode = 'text', options = {}) {
    if (!text) return [];
    if (mode === 'regex' || mode === 'simple') {
        return text.split('\n').map((word) => word.trim()).filter(Boolean);
    }
    return normalizeTextSeparatorText(text).split(', ').filter(Boolean);
}
