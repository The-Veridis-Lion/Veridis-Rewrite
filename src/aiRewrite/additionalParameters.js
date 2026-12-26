import { parseAiRequestOptions } from './requestOptions.js';

// 兼容 3.5 的 API 预设和 3.6 的附加标头。
export function hasAdditionalParameters(settings = {}) {
    return [settings.additionalParameters, settings.excludedParameters, settings.customIncludeHeaders]
        .some(value => String(value || '').trim());
}

export function buildAdditionalApiParams(settings = {}) {
    const { additional, excluded } = parseAiRequestOptions(settings);
    const params = {};
    if (Object.keys(additional).length) params.custom_include_body = additional;
    if (excluded.length) params.custom_exclude_body = excluded;
    if (String(settings.customIncludeHeaders || '').trim()) {
        params.custom_include_headers = parseAiRequestOptions({ additionalParameters: settings.customIncludeHeaders }).additional;
    }
    return params;
}
