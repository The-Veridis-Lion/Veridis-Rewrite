// 负责 Veridis 版本检查、更新对话框与更新入口；检查由用户在工具页手动触发。
import { getAppContext } from '../host/appContext.js';
import { logger } from '../log.js';
import { showConfirmModal, showToast } from '../ui/notifications.js';

const remoteManifestRepository = 'TwilitWind/Veridis-Rewrite';

let updateState = null;
let localVersion = '';
let updateContext = { versionInfo: null, isGlobal: false };
let checkInFlight = false;
let updateInFlight = false;
let statusMessage = '';
let updateError = '';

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

function projectUpdateSurfaces() {
    projectToolsVersion();
    projectFeedbackUpdateWarning();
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

    const appContext = getAppContext();
    try {
        const manifest = await appContext.readExtensionManifest(appContext.veridisExternalId);
        localVersion = String(manifest?.version || '').trim();
    } catch (error) {
        localVersion = '';
        statusMessage = '无法读取本地版本信息。';
        logger.error('[Veridis Update] Failed to read the local manifest.', error);
    }
    projectUpdateSurfaces();
}

async function checkForUpdates() {
    if (checkInFlight || updateInFlight) return;
    checkInFlight = true;
    statusMessage = '';
    updateError = '';
    projectToolsVersion();

    try {
        const appContext = getAppContext();
        const manifest = await appContext.readExtensionManifest(appContext.veridisExternalId);
        localVersion = String(manifest?.version || '').trim();
        if (!localVersion) throw new Error('Local version is missing.');

        const remoteManifest = await readRemoteManifest();
        const remoteVersion = String(remoteManifest?.version || '').trim();
        if (!remoteVersion) throw new Error('Remote version is missing.');

        let kind;
        let note;
        if (remoteVersion !== localVersion) {
            kind = 'formal';
            note = String(remoteManifest?.update_note || '').trim();
        } else {
            // 版本号一致即视为最新。仅当额外的 GitHub ref 请求成功、且两端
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

        updateState = { kind, localVersion, remoteVersion, updateNote: note, isGlobal: updateContext.isGlobal };
        projectUpdateSurfaces();

        if (kind === 'latest') {
            showToast('已是最新版本', undefined, 'success');
            return;
        }

        const lines = [
            `当前版本 v${localVersion}`,
            kind === 'formal' ? `最新版本 v${remoteVersion}` : '远端有新的修复提交',
        ];
        if (note) lines.push('', '更新说明', note);
        const confirmed = await showConfirmModal(lines.join('\n'), {
            title: kind === 'formal' ? `发现新版本 v${remoteVersion}` : '发现修复更新',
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
