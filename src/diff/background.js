/** 每次比较一个可取消的按需 worker；没有持久缓存，也没有主线程回退。 */
function runComparison(kind, payload, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(signal.reason); return; }
        let worker;
        const finish = (error, result) => {
            signal?.removeEventListener('abort', abort);
            if (worker) {
                worker.onmessage = worker.onerror = worker.onmessageerror = null;
                worker.terminate();
            }
            if (error) reject(error);
            else resolve(result);
        };
        const abort = () => finish(signal.reason);
        try {
            worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
            worker.onmessage = ({ data }) => finish(data.error ? new Error(data.error) : null, data.result);
            worker.onerror = (event) => {
                event.preventDefault();
                finish(new Error(event.message || '文本比较任务执行失败。'));
            };
            worker.onmessageerror = () => finish(new Error('无法读取文本比较结果。'));
            signal?.addEventListener('abort', abort, { once: true });
            worker.postMessage({ kind, ...payload });
        } catch (error) {
            finish(error);
        }
    });
}

/** visibleSections 为 null 表示全部来源；数组表示只渲染这些来源的改写。 */
export function renderDiffDocumentInBackground(pairs, mode, { signal, visibleSections = null } = {}) {
    return runComparison('document', { pairs, mode, visibleSections }, signal);
}

export function compareTextPairsInBackground(pairs, { signal } = {}) {
    return runComparison('pairs', { pairs }, signal);
}
