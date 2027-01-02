// 负责 Veridis 版本检查、更新对话框与更新入口；启动即自动检查一次，用户也可在工具页手动检查。
import { getAppContext } from '../host/appContext.js';
import { logger } from '../log.js';
import { showConfirmModal, showToast } from '../ui/notifications.js';

const remoteManifestRepository = 'The-Veridis-Lion/Veridis-Rewrite';

let updateState = null;
let localVersion = '';
let updateContext = { versionInfo: null, isGlobal: false };
let checkInFlight = false;
let updateInFlight = false;
let statusMessage = '';
let updateError = '';
// 自动检查本次页面会话只做一次：成功、失败、手动检查过都算做过，不重复、不重试。
let autoCheckDone = false;

// 语义化版本比较：a>b 返回 1，a<b 返回 -1，相等返回 0。
// 避免字符串直比把 3.10 误判成比 3.9 小。
function compareVersions(left, right) {
    const parse = (value) => String(value || '').trim().split(/[.\-]/).map((part) => {
        const num = Number(part);
        return Number.isFinite(num) ? num : part;
    });
    const a = parse(left);
    const b = parse(right);
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
        const x = a[i] ?? 0;
        const y = b[i] ?? 0;
        if (x === y) continue;
        if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1;
        return String(x) > String(y) ? 1 : -1;
    }
    return 0;
}

function makeElement(tagName, className, text = '') {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
}

function releaseNoteItems(note) {
    return String(note || '').split(/[；;]/).map((item) => item.trim()).filter(Boolean);
}

function appendStatusRow(container, version, status, statusClass = '') {
    const row = makeElement('div', 'blai-tools-version-status-row');
    const current = makeElement('div', 'blai-tools-version-current');
    current.append(makeElement('span', 'blai-tools-version-label', '当前版本'));
    current.append(makeElement('strong', 'blai-tools-version-value', version ? `v${version}` : '—'));
    row.append(current);
    row.append(makeElement('p', `blai-tools-version-status ${statusClass}`.trim(), status));
    container.append(row);
}

function appendReleaseItems(container, items) {
    const normalizedItems = items.map((item) => String(item || '').trim()).filter(Boolean);
    if (!normalizedItems.length) return;
    const list = makeElement('ul', 'blai-tools-version-note-list');
    normalizedItems.forEach((item) => list.append(makeElement('li', '', item)));
    container.append(list);
}

function appendReleaseNotes(container, note) {
    appendReleaseItems(container, releaseNoteItems(note));
}

function resolveStatus() {
    if (updateInFlight) return '正在更新…';
    if (checkInFlight) return '正在检查更新…';
    if (statusMessage) return statusMessage;
    if (updateState?.kind === 'latest') return '已是最新版本';
    if (updateState?.kind === 'formal') return `检测到新版本 v${updateState.remoteVersion}`;
    if (updateState) return '检测到修复更新';
    return '点击检查更新获取版本信息';
}

function appendCheckAction(container) {
    const action = makeElement('button', 'blai-tools-version-check-action', checkInFlight ? '检查中…' : updateInFlight ? '更新中…' : '检查更新');
    action.type = 'button';
    action.dataset.updateAction = 'check';
    action.disabled = checkInFlight || updateInFlight;
    container.append(action);
}

function projectToolsVersion() {
    const content = document.getElementById('blai-tools-version-content');
    if (!content) return;
    content.replaceChildren();

    const details = makeElement('div', 'blai-tools-version-details');
    const body = makeElement('div', 'blai-tools-version-body');
    const statusClass = updateState?.kind === 'latest' ? 'is-latest' : updateState ? 'is-update' : '';
    appendStatusRow(details, localVersion, resolveStatus(), statusClass);
    if (updateState) appendReleaseNotes(body, updateState.updateNote);
    appendCheckAction(body);
    details.append(body);
    content.append(details);

    const error = makeElement('p', 'blai-tools-version-error', updateError);
    error.id = 'blai-tools-version-error';
    error.hidden = !updateError;
    content.append(error);
}

export function projectFeedbackUpdateWarning() {
    const form = document.getElementById('blai-feedback-form');
    // 表单常驻右侧栏，提示块跟着表单走；不再往日志内容区插入。
    const content = form?.parentElement;
    if (!form || !content) return;
    content.querySelector('.blai-feedback-update-warning')?.remove();
    if (!updateState || updateState.kind === 'latest') return;

    const warning = makeElement('p', 'blai-feedback-update-warning', '请先更新插件，再提交反馈。');
    warning.setAttribute('role', 'note');
    content.insertBefore(warning, form);
}

function projectNewBadge() {
    const hasUpdate = Boolean(updateState && updateState.kind !== 'latest');
    const title = document.getElementById('blai-tools-version-title');
    if (title) {
        let badge = title.querySelector('.blai-tools-version-new');
        if (!badge) {
            badge = makeElement('span', 'blai-tools-version-new', 'New!');
            title.append(badge);
        }
        badge.hidden = !hasUpdate;
    }
    document.querySelectorAll('#blai-purifier-popup [data-page-target="tools"]').forEach((button) => {
        let dot = button.querySelector('.blai-tools-update-dot');
        if (!dot) {
            dot = makeElement('span', 'blai-tools-update-dot');
            dot.setAttribute('aria-hidden', 'true');
            button.append(dot);
        }
        dot.hidden = !hasUpdate;
    });
}

function projectUpdateSurfaces() {
    projectToolsVersion();
    projectFeedbackUpdateWarning();
    projectNewBadge();
}

async function readRemoteManifest() {
    const response = await fetch(`https://raw.githubusercontent.com/${remoteManifestRepository}/main/manifest.json`, {
        cache: 'no-store',
    });
    if (!response.ok) throw new Error(`Remote manifest request returned HTTP ${response.status}.`);
    return await response.json();
}

async function readRemoteMainCommitSha() {
    const response = await fetch(`https://api.github.com/repos/${remoteManifestRepository}/git/ref/heads/main`, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
    });
    if (!response.ok) throw new Error(`Remote main reference request returned HTTP ${response.status}.`);
    const reference = await response.json();
    return reference.object?.sha;
}

export async function initializeUpdateStatus({ versionInfo, isGlobal } = {}) {
    updateState = null;
    updateContext = { versionInfo, isGlobal: isGlobal === true };
    checkInFlight = false;
    updateInFlight = false;
    statusMessage = '';
    updateError = '';
    localVersion = '';

    // 先无条件投影：检查更新按钮不依赖清单读取或任何网络请求。
    // 即使本地清单读取失败/挂起，版本区也能立刻用，不会停在模板占位文字。
    projectUpdateSurfaces();

    const appContext = getAppContext();
    try {
        const manifest = await appContext.readExtensionManifest(appContext.veridisExternalId);
        localVersion = String(manifest?.version || '').trim();
    } catch (error) {
        statusMessage = '无法读取本地版本信息。';
        logger.error('[Veridis Update] Failed to read the local manifest.', error);
    }
    projectUpdateSurfaces();
}

// commit 信息只用于反馈上报与同版本精细比对，属于后置增强。
// 抓取完成后喂入即可，渲染不依赖它，因此不重新投影版本区。
export function setVersionInfo(versionInfo) {
    updateContext.versionInfo = versionInfo;
}

// 取本地版本 + 远端版本并判定状态。纯计算、不投影、不弹窗，手动与自动检查共用。
// 任何一步失败都向上抛，由调用方决定如何呈现（手动提示、自动静默）。
async function fetchUpdateState() {
    const appContext = getAppContext();
    const manifest = await appContext.readExtensionManifest(appContext.veridisExternalId);
    const local = String(manifest?.version || '').trim();
    if (!local) throw new Error('Local version is missing.');

    const remoteManifest = await readRemoteManifest();
    const remote = String(remoteManifest?.version || '').trim();
    if (!remote) throw new Error('Remote version is missing.');

    let kind;
    let note;
    if (compareVersions(remote, local) > 0) {
        kind = 'formal';
        note = String(remoteManifest?.update_note || '').trim();
    } else {
        // 版本号相同或更低即视为最新。仅当额外的 GitHub ref 请求成功、且两端
        // commit sha 都是完整 40 位且不同时，才降级判为 minor（同版本补提交）。
        // 该请求是非必需的增强比对：限流 / 断网 / 证书失败都不能让"已是最新版本"
        // 变成"检查更新失败"——这正是用户看到的现象。
        let isLatest = true;
        try {
            const localSha = String(updateContext.versionInfo?.currentCommitHash || '').trim();
            const remoteSha = await readRemoteMainCommitSha();
            const comparable = /^[0-9a-f]{40}$/.test(localSha) && /^[0-9a-f]{40}$/.test(remoteSha);
            if (comparable) isLatest = localSha === remoteSha;
        } catch (error) {
            logger.warn('[Veridis Update] Commit sha comparison skipped.', error);
        }
        kind = isLatest ? 'latest' : 'minor';
        note = String((isLatest ? manifest : remoteManifest)?.update_note || '').trim();
    }
    return { kind, localVersion: local, remoteVersion: remote, updateNote: note, isGlobal: updateContext.isGlobal };
}

// 启动时自动检查一次：失败静默（不改状态、不弹提示、不重试）。
// 成功时把结果落到 updateState 并投影，让角标与版本区反映最新判定。
// 工具页入口仍调用本函数作为兜底；autoCheckDone 保证同一页面会话只发一次。
export async function autoCheckForUpdates() {
    if (autoCheckDone || checkInFlight || updateInFlight) return;
    autoCheckDone = true;
    try {
        const result = await fetchUpdateState();
        localVersion = result.localVersion;
        statusMessage = '';
        updateError = '';
        updateState = result;
        projectUpdateSurfaces();
    } catch (error) {
        // 检测不到（无网络 / 无代理 / 限流）是预期情况：不打扰用户，
        // 也不把 statusMessage 写成"连接失败"，让版本区保持"点击检查更新获取版本信息"。
        logger.warn('[Veridis Update] Silent auto-check skipped.', error);
    }
}

async function checkForUpdates() {
    if (checkInFlight || updateInFlight) return;
    autoCheckDone = true;
    checkInFlight = true;
    statusMessage = '';
    updateError = '';
    projectToolsVersion();

    try {
        const result = await fetchUpdateState();
        localVersion = result.localVersion;
        updateState = result;
        projectUpdateSurfaces();
        if (result.kind === 'latest') {
            showToast('已是最新版本', undefined, 'success');
            return;
        }

        const note = result.updateNote;
        const lines = [
            `当前版本 v${result.localVersion}`,
            result.kind === 'formal' ? `最新版本 v${result.remoteVersion}` : '远端有新的修复提交',
        ];
        if (note) lines.push('', '更新说明', note);
        const confirmed = await showConfirmModal(lines.join('\n'), {
            title: result.kind === 'formal' ? `发现新版本 v${result.remoteVersion}` : '发现修复更新',
            okText: '更新并刷新',
            cancelText: '稍后',
        });
        if (confirmed) await updateAndReload();
    } catch (error) {
        logger.error('[Veridis Update] Failed to check for updates.', error);
        // 检查更新失败只影响"能否读到远端版本"，不代表插件异常；文案说清这一点，
        // 不再用笼统的"检查更新失败"吓人（当前版本始终照常显示，见 localVersion）。
        statusMessage = '暂时无法连接更新源，请稍后重试';
        projectToolsVersion();
        showToast('暂时无法连接更新源，请稍后重试', undefined, 'error');
    } finally {
        checkInFlight = false;
        projectToolsVersion();
    }
}

async function updateAndReload() {
    if (updateInFlight || !updateState || updateState.kind === 'latest') return;
    const context = getAppContext().getSillyTavernContext?.();
    const extensionFolderName = getAppContext().veridisExtensionFolderName;
    const getRequestHeaders = context?.getRequestHeaders;
    if (typeof getRequestHeaders !== 'function') {
        updateError = '无法获取酒馆请求凭据，请稍后重试。';
        projectToolsVersion();
        return;
    }

    updateInFlight = true;
    updateError = '';
    projectToolsVersion();
    try {
        // 先获取所有远程分支，包括浅层发布分支安装中的 main。
        const branchesResponse = await fetch('/api/extensions/branches', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ extensionName: extensionFolderName, global: updateState.isGlobal }),
        });
        if (!branchesResponse.ok) throw new Error(`Extension branches request returned HTTP ${branchesResponse.status}.`);

        const switchResponse = await fetch('/api/extensions/switch', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ extensionName: extensionFolderName, global: updateState.isGlobal, branch: 'origin/main' }),
        });
        if (!switchResponse.ok) throw new Error(`Extension switch request returned HTTP ${switchResponse.status}.`);

        // SillyTavern 会拉取当前分支；只有在检出 main 之后才走到这里。
        const response = await fetch('/api/extensions/update', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ extensionName: extensionFolderName, global: updateState.isGlobal }),
        });
        if (!response.ok) throw new Error(`Extension update request returned HTTP ${response.status}.`);
        await response.json();
        globalThis.location.reload();
    } catch (error) {
        logger.error('[Veridis Update] Extension update failed.', error);
        const message = error instanceof Error ? error.message : String(error);
        // 本地开发副本与装机副本共用目录，源码同步会让该 Git 工作区变脏；
        // SillyTavern 切分支会直接 500。此时不要把裸 HTTP 错误甩给用户。
        updateError = /HTTP 500|checkout|local changes/i.test(message)
            ? '当前副本有未提交的改动，无法在线更新。请保留本地改动，改用扩展管理更新。'
            : '更新失败，请稍后重试。';
    } finally {
        updateInFlight = false;
        projectToolsVersion();
    }
}

export function bindUpdateStatusEvents() {
    $(document).off('click', '#blai-tools-version-section [data-update-action="check"]').on('click', '#blai-tools-version-section [data-update-action="check"]', checkForUpdates);
}
