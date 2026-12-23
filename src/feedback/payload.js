// 负责显式匿名反馈载荷构造与附件投影。
import { getAppContext } from '../host/appContext.js';
import { getAiRewriteRuntimeLog } from '../aiRewrite/debug.js';
import { getDeepCleanDiagnosticSlots, projectDeepCleanSafeDiagnostic } from '../deepClean/diagnostics.js';
import { getMvuIntegrationSignal } from '../integrations/mvu.js';
import { getVeridisRuntimeLabel } from '../integrations/tauriTavern.js';
import { collectTavernHelperFeedbackEnvironment } from '../integrations/tavernHelper.js';

export const feedbackTypes = Object.freeze(['Bug', 'Feature']);
export const feedbackAreas = Object.freeze([
    'Deep Clean',
    'AI Rewrite',
    'Program Rewrite',
    'Streaming Filter',
    'Regex',
    'Diff / Review',
    'Rule Search',
    'Settings / API',
    'UI / Layout',
    'Third-party Integration',
    'Other',
]);

function requiredText(value, fieldName) {
    const text = String(value || '').trim();
    if (!text) throw new Error(`请填写${fieldName}。`);
    return text;
}

function requiredReaderValue(reader, fieldName) {
    const value = typeof reader === 'function' ? String(reader() || '').trim() : '';
    if (!value) throw new Error(`无法获取${fieldName}。`);
    return value;
}

function projectExtension(extension) {
    return {
        externalId: String(extension?.externalId || ''),
        displayName: String(extension?.displayName || ''),
        version: String(extension?.version || ''),
    };
}

export function collectInstalledEnabledExtensions({
    externalIds = [],
    manifestsByExternalId = {},
} = {}) {
    return (Array.isArray(externalIds) ? externalIds : []).map((externalId) => {
        const manifest = manifestsByExternalId?.[externalId];
        return projectExtension({
            externalId,
            displayName: manifest?.display_name || externalId,
            version: manifest?.version || '',
        });
    });
}

export function getEnabledExtensionExternalIds({
    extensionNames = [],
    extensionTypes = {},
    disabledExtensions = [],
    veridisExternalId = '',
} = {}) {
    const disabled = new Set(Array.isArray(disabledExtensions) ? disabledExtensions : []);
    return (Array.isArray(extensionNames) ? extensionNames : [])
        .filter((externalId) => (
            (extensionTypes?.[externalId] === 'local' || extensionTypes?.[externalId] === 'global')
            && externalId !== veridisExternalId
            && !disabled.has(externalId)
        ));
}

export function getFeedbackPayloadReaders() {
    const appContext = getAppContext();
    return {
        veridisExternalId: appContext.veridisExternalId,
        readExtensionManifest: appContext.readExtensionManifest,
        getVeridisCommit: appContext.getVeridisCommit,
        getSillyTavernVersion: appContext.getSillyTavernVersion,
        getAiRewriteDiagnosticConfig: appContext.getAiRewriteDiagnosticConfig,
        getPlatform: appContext.getCoarsePlatform,
        getRuntime: getVeridisRuntimeLabel,
        getMvuSignal: getMvuIntegrationSignal,
        getInstalledEnabledExtensions: appContext.getInstalledEnabledExtensions,
        getTavernHelperFeedbackEnvironment: collectTavernHelperFeedbackEnvironment,
        getRuntimeLog: getAiRewriteRuntimeLog,
        getDeepCleanDiagnosticSlots,
    };
}

export function buildFeedbackPayload(form = {}, selected = {}, readers = getFeedbackPayloadReaders()) {
    const type = String(form.type || '');
    if (!feedbackTypes.includes(type)) throw new Error('请选择反馈类型。');

    const area = [...new Set(Array.isArray(form.area) ? form.area : [])];
    if (area.length === 0 || area.some((value) => !feedbackAreas.includes(value))) {
        throw new Error('请至少选择一个涉及区域。');
    }

    const mvuSignal = typeof readers.getMvuSignal === 'function' ? readers.getMvuSignal() : '';
    if (mvuSignal !== 'detected' && mvuSignal !== 'not_detected') {
        throw new Error('无法获取 MVU 集成状态。');
    }

    const aiRewriteConfig = readers.getAiRewriteDiagnosticConfig();
    const payload = {
        schemaVersion: 1,
        type,
        area,
        title: requiredText(form.title, '标题'),
        details: requiredText(form.details, '详细说明'),
        environment: {
            pluginVersion: requiredReaderValue(readers.getPluginVersion, '插件版本'),
            veridisCommit: typeof readers.getVeridisCommit === 'function' ? String(readers.getVeridisCommit() || '').trim() : '',
            sillyTavernVersion: requiredReaderValue(readers.getSillyTavernVersion, '酒馆版本'),
            runtime: requiredReaderValue(readers.getRuntime, '运行环境'),
            platform: requiredReaderValue(readers.getPlatform, '系统平台'),
            mvuSignal,
            aiRewrite: {
                baseUrl: aiRewriteConfig.baseUrl,
                model: aiRewriteConfig.model,
                sampling: {
                    temperature: aiRewriteConfig.temperature,
                    topP: aiRewriteConfig.topP,
                    topK: aiRewriteConfig.topK,
                    frequencyPenalty: aiRewriteConfig.frequencyPenalty,
                    presencePenalty: aiRewriteConfig.presencePenalty,
                    repetitionPenalty: aiRewriteConfig.repetitionPenalty,
                    maxTokens: aiRewriteConfig.maxTokens,
                },
                limits: {
                    timeoutMs: aiRewriteConfig.timeoutMs,
                    maxRetries: aiRewriteConfig.maxRetries,
                    maxItemsPerRequest: aiRewriteConfig.maxItemsPerRequest,
                    maxContextChars: aiRewriteConfig.maxContextChars,
                },
            },
        },
    };

    const diagnostics = {};
    if (selected.installedEnabledExtensions === true) {
        const extensions = readers.getInstalledEnabledExtensions();
        const tavernHelperEnvironment = readers.getTavernHelperFeedbackEnvironment();
        diagnostics.installedEnabledExtensions = [
            ...(Array.isArray(extensions) ? extensions : []),
            ...(Array.isArray(tavernHelperEnvironment) ? tavernHelperEnvironment : []),
        ].map(projectExtension);
    }
    if (selected.runtimeLog === true) {
        diagnostics.aiRewrite = readers.getRuntimeLog();
    }

    const deepCleanSelections = {
        latestFailure: selected.deepCleanLatestFailure === true,
        previousFailure: selected.deepCleanPreviousFailure === true,
        lastSuccess: selected.deepCleanLastSuccess === true,
    };
    if (Object.values(deepCleanSelections).some(Boolean)) {
        const slots = readers.getDeepCleanDiagnosticSlots();
        const deepClean = {};
        Object.entries(deepCleanSelections).forEach(([slot, isSelected]) => {
            const safeRecord = isSelected ? projectDeepCleanSafeDiagnostic(slots?.[slot]) : null;
            if (safeRecord) deepClean[slot] = safeRecord;
        });
        if (Object.keys(deepClean).length > 0) diagnostics.deepClean = deepClean;
    }

    if (Object.keys(diagnostics).length > 0) payload.diagnostics = diagnostics;
    return payload;
}
