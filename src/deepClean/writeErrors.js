// Owns failure categories shared by resource writers and Shujuku validation.
// Error text stays with the live review. Only fixed categories reach diagnostics.
export class DeepCleanWriteError extends Error {
    constructor(reason, message, options) {
        super(message, options);
        this.reason = reason;
    }
}

// The server accepted a write. Retrying the whole unit could lose later edits.
export class DeepCleanPartialWriteError extends Error {}

// A cancelled write has no receipt. Already issued requests still finish verification.
export class DeepCleanWriteStopped extends Error {}

// Only an explicit pre-write rejection proves that the change was not saved.
// An accepted request with a later conflict (including V1 migration) takes precedence.
const rejected = {
    conflict: '内容已变化，请保留当前编辑并重新扫描',
    target_missing: '目标缺失或定位不明确，请检查对应内容是否仍然存在',
    missing_integrity: '缺少聊天版本标识，请在 Luker 中打开并保存该聊天后重新扫描',
    shujuku_validation: 'Shujuku 数据未通过校验，请检查对应表格和单元格',
};

export function preWriteRejectionAdvice(reason) {
    return Object.hasOwn(rejected, reason) ? rejected[reason] : '';
}

export function getDeepCleanWriteFailure(error) {
    const partial = error instanceof DeepCleanPartialWriteError;
    const cause = partial ? error.cause : error;
    if (cause instanceof DeepCleanWriteError) return cause.reason;
    if (cause instanceof DeepCleanWriteStopped) return 'stopped_after_write';
    const status = cause?.status;
    if (Number.isInteger(status) && status >= 100 && status <= 599) return `http_${status}`;
    return partial ? 'verification_failed' : 'write_error';
}
