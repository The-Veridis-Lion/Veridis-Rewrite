/** 跨模块共用的纯数据/文本原语；无宿主依赖，不引入业务语义。 */

export function isRecord(value) {
    return !!(value && typeof value === 'object' && !Array.isArray(value));
}

export function isObject(value) {
    return isRecord(value);
}

export function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
}

export function escapeRegExpLiteral(value) {
    return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
