// Rule/input semantics only; no execution or persistence.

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

export function parseInputToWords(text, mode = 'text', options = {}) {
    if (!text) return [];
    const source = String(text);
    const isTarget = options.isTarget !== false;
    if (mode === 'regex' || mode === 'simple') {
        const words = source.split('\n').map(w => w.trim());
        if (isTarget) return words.filter(w => w);
        return source.trim() ? words.filter(w => w) : [];
    }
    const noQuotes = source.replace(/['\"‘’”“”]/g, ' ');
    const textWords = isTarget
        ? noQuotes.split(/[\s,，、\n]+/)
        : noQuotes.split(/[,\n，、]/);
    const words = textWords.map(w => w.trim());
    return isTarget ? words.filter(w => w) : (source.trim() ? words.filter(w => w) : []);
}

export function countEnabledAiSubRules(rules = []) {
    return (Array.isArray(rules) ? rules : []).reduce((total, rule) => {
        if (!rule || rule.enabled === false) return total;
        const subRules = Array.isArray(rule.subRules) ? rule.subRules : [];
        return total + subRules.filter((sub) => sub
            && sub.enabled !== false
            && sub.rewriteMode === 'ai').length;
    }, 0);
}

export function ruleRisk(group, sub) {
    const labels = [];
    if (isRuleActivationWarningEnabled(group)) labels.push('高风险组');
    if (!sub.replacements?.length || sub.replacements.some(item => item == null || item === '')) {
        labels.push(sub.rewriteMode === 'ai' ? '回退可能删除' : '含删除操作');
    }
    return labels.join(' · ');
}

// A repeated pattern is a review hint, not proof that the two actions conflict.
export function repeatedTargets(rules) {
    const owners = new Map();
    const repeated = new Set();
    for (const group of rules) {
        if (group.enabled === false) continue;
        for (const sub of group.subRules || []) {
            if (sub.enabled === false) continue;
            for (const target of sub.targets || []) {
                const key = JSON.stringify([sub.mode || 'text', target]);
                const previous = owners.get(key);
                if (previous && previous !== sub) repeated.add(previous).add(sub);
                owners.set(key, sub);
            }
        }
    }
    return repeated;
}
