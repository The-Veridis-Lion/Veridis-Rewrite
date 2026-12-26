import { applyLocalEdits } from './localEdits.js';
import { recordAiRewriteDebug } from './debug.js';

export class AiRewriteResponseFormatError extends Error {
    constructor(message, cause = null, diagnostic = null) {
        super(message);
        this.name = 'AiRewriteResponseFormatError';
        if (cause) this.cause = cause;
        if (diagnostic) this.diagnostic = diagnostic;
    }
}

export function isAiRewriteResponseFormatError(error) {
    return error instanceof AiRewriteResponseFormatError
        || error?.name === 'AiRewriteResponseFormatError';
}

function collectJsonObjectCandidates(rawText) {
    const source = String(rawText ?? '');
    const candidates = [];
    const seen = new Set();
    const push = (value, origin) => {
        const text = String(value ?? '').trim();
        if (!text || seen.has(text)) return;
        seen.add(text);
        candidates.push({ text, origin });
    };

    // 1) 裸 JSON：最常见，也是默认提示词要求模型输出的形态。
    push(source.trim(), 'raw');

    // 2) Markdown 代码块：模型即使收到 json_object 也常给 ``` / ```json / ```JSON 包一层。
    //    语言标记大小写不敏感；允许同一行开头或换行后开始正文。
    const fenceRegex = /```[ \t]*([A-Za-z0-9_+-]*)[ \t]*(?:\r?\n)?([\s\S]*?)```/g;
    let fenceMatch;
    while ((fenceMatch = fenceRegex.exec(source)) !== null) {
        push(fenceMatch[2], fenceMatch[1] ? `fence-${fenceMatch[1].toLowerCase()}` : 'fence');
    }

    // 3) 前后夹解释文字：从每个 { 起做括号/字符串扫描，提取完整的 JSON 对象候选。
    //    不能用简单正则切到第一个 }，字符串里的 } 和转义引号会把它截断。
    for (let start = 0; start < source.length; start += 1) {
        if (source[start] !== '{') continue;
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let index = start; index < source.length; index += 1) {
            const char = source[index];
            if (inString) {
                if (escaped) { escaped = false; continue; }
                if (char === '\\') { escaped = true; continue; }
                if (char === '"') inString = false;
                continue;
            }
            if (char === '"') { inString = true; continue; }
            if (char === '{') depth += 1;
            else if (char === '}') {
                depth -= 1;
                if (depth === 0) {
                    push(source.slice(start, index + 1), 'embedded');
                    start = index;
                    break;
                }
            }
        }
    }
    return candidates;
}

export function getAiRewriteResponseFormat(rawText) {
    for (const candidate of collectJsonObjectCandidates(rawText)) {
        try {
            const parsed = JSON.parse(candidate.text);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return candidate.origin;
        } catch {
            // 继续找下一个候选；解析成功与否由 parseAiRewriteResponseObject 统一负责。
        }
    }
    return 'none';
}

export function parseAiRewriteResponseObject(rawText) {
    const raw = String(rawText ?? '');
    const candidates = collectJsonObjectCandidates(raw);
    if (candidates.length === 0) {
        throw new AiRewriteResponseFormatError('API 返回不是单个 JSON 对象', null, {
            reason: 'not-json-object',
            rawLength: raw.length,
            preview: raw.slice(0, 300),
        });
    }

    let parseFailure = null;
    let invalidObject = null;
    for (const candidate of candidates) {
        let parsed;
        try {
            parsed = JSON.parse(candidate.text);
        } catch (error) {
            if (!parseFailure) parseFailure = { error, candidate };
            continue;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            if (!invalidObject) invalidObject = candidate;
            continue;
        }
        return parsed;
    }

    if (invalidObject) {
        throw new AiRewriteResponseFormatError('API 返回不是 id 到改写文本的 JSON 对象', null, {
            reason: 'invalid-rewrite-map',
            source: invalidObject.origin,
            preview: invalidObject.text.slice(0, 300),
        });
    }
    const error = parseFailure?.error;
    const candidate = parseFailure?.candidate;
    throw new AiRewriteResponseFormatError('API 返回的 JSON 无法解析', error || null, {
        reason: 'json-parse-error',
        error: error?.message || String(error || ''),
        source: candidate?.origin || 'unknown',
        rawLength: raw.length,
        preview: candidate?.text.slice(0, 300) || raw.slice(0, 300),
    });
}

export function validateAiRewriteTargetValue(id, rawValue) {
    if (typeof rawValue !== 'string') {
        throw new AiRewriteResponseFormatError(`API 返回 ${id} 的改写结果不是字符串`);
    }
    return rawValue;
}

export function validateAiRewriteEntries(returnedEntries, itemById) {
    if (returnedEntries.length !== itemById.size) {
        throw new AiRewriteResponseFormatError(
            `API 返回改写数量不一致：需要 ${itemById.size} 项，实际 ${returnedEntries.length} 项`,
            null,
            {
                reason: 'rewrite-count-mismatch',
                expectedCount: itemById.size,
                returnedCount: returnedEntries.length,
            },
        );
    }

    const accepted = new Map();
    for (const [rawId, rawValue] of returnedEntries) {
        const id = String(rawId || '');
        if (!itemById.has(id)) throw new AiRewriteResponseFormatError(`API 返回未知改写 id：${id || '(空)'}`);
        try {
            // Preserve the original preset protocol; accept the experimental format only
            // as a validated compatibility input, never require it from existing presets.
            accepted.set(id, typeof rawValue === 'string'
                ? validateAiRewriteTargetValue(id, rawValue)
                : applyLocalEdits(itemById.get(id).text, rawValue));
        } catch (error) {
            throw new AiRewriteResponseFormatError(`API 返回 ${id} 的局部修改无效：${error.message}`, error);
        }
    }
    return accepted;
}

export function validateAiRewriteResponse(rawText, itemById) {
    const parsed = parseAiRewriteResponseObject(rawText);
    return validateAiRewriteEntries(Object.entries(parsed), itemById);
}

export function parseAiResponse(rawText, itemById) {
    try {
        const accepted = validateAiRewriteResponse(rawText, itemById);
        recordAiRewriteDebug('parse-result', {
            returnedCount: itemById.size,
            acceptedCount: accepted.size,
            rejectedCount: 0,
            format: getAiRewriteResponseFormat(rawText),
        });
        return accepted;
    } catch (error) {
        if (error?.diagnostic) recordAiRewriteDebug('parse-failed', error.diagnostic, 'warn');
        throw error;
    }
}
