// 负责 Veridis 版本检查、更新对话框与更新入口；启动即自动检查一次，用户也可在工具页手动检查。
import { getAppContext } from '../host/appContext.js';
import { logger } from '../log.js';
import { showConfirmModal, showToast } from '../ui/notifications.js';

let updateState = null;
let localVersion = '';
let updateContext = {};
let checkInFlight = false;
let updateInFlight = false;
let statusMessage = '';
let updateError = '';
// 自动检查本次页面会话只做一次：成功、失败、手动检查过都算做过，不重复、不重试。
let autoCheckDone = false;

export function compareBuildVersions(left, right) {
    const parse = value => String(value).match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-fix\.(\d+))?$/);
    const a = parse(left);
    const b = parse(right);
    if (!a || !b) return null;
    for (let i = 1; i <= 4; i++) {
        const difference = Number(a[i] || 0) - Number(b[i] || 0);
        if (difference) return Math.sign(difference);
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
    if (updateState) {
        const { repository, branch } = updateState.source;
        details.append(makeElement('p', 'blai-tools-version-status', `更新来源：${repository} · ${branch}`));
        appendReleaseNotes(body, updateState.updateNote);
    }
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

async function readRemoteJson(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const response = await fetch(url, { ...options, cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`Version request returned HTTP ${response.status}.`);
        return await response.json();
    } finally {
        clearTimeout(timeout);
    }
}

export function resolveUpdateSource(versionInfo) {
    const remote = String(versionInfo?.remoteUrl || '').trim();
    const match = remote.match(/^(?:https:\/\/(?:[\w.-]+@)?github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
    const branch = String(versionInfo?.currentBranchName || '').replace(/^refs\/heads\//, '').trim();
    if (!match || !branch || branch.startsWith('/') || branch.endsWith('/') || branch.includes('//') || branch === 'HEAD' || /[\s~^:?*\[\]\\]/.test(branch) || branch.includes('..')) return null;
    return { repository: `${match[1]}/${match[2]}`, branch };
}

export async function initializeUpdateStatus({ readVersionInfo, isGlobal } = {}) {
    updateState = null;
    autoCheckDone = false;
    updateContext = { readVersionInfo, isGlobal: isGlobal === true };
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

// 酒馆用 Git 判断当前分支是否落后。仅在有更新时读取同一来源的发布说明。
export async function fetchUpdateState() {
    const app = getAppContext();
    const manifest = await app.readExtensionManifest(app.veridisExternalId);
    const local = String(manifest?.version || '').trim();
    const info = await updateContext.readVersionInfo();
    const source = resolveUpdateSource(info);
    const current = String(info?.currentCommitHash || '');
    if (!local || !source || !current || typeof info.isUpToDate !== 'boolean') {
        throw new Error('无法确认安装来源或分支，请在酒馆的扩展管理中检查更新。');
    }
    const state = { localVersion: local, source, current, isGlobal: updateContext.isGlobal };
    if (info.isUpToDate) return { ...state, kind: 'latest', updateNote: manifest.update_note };

    const ref = source.branch.split('/').map(encodeURIComponent).join('/');
    const url = `https://raw.githubusercontent.com/${source.repository}/refs/heads/${ref}/manifest.json`;
    const remoteManifest = await readRemoteJson(url);
    const remote = String(remoteManifest?.version || '').trim();
    const comparison = compareBuildVersions(local, remote);
    if (comparison === null) throw new Error('无法比较版本，请在酒馆的扩展管理中检查更新。');
    if (comparison > 0) throw new Error(`本地版本高于分支版本 v${remote}，不进行降级。`);
    return { ...state, kind: comparison < 0 ? 'formal' : 'minor',
        remoteVersion: remote, updateNote: String(remoteManifest.update_note || '').trim() };
}

export async function autoCheckForUpdates() {
    if (autoCheckDone || checkInFlight || updateInFlight) return;
    autoCheckDone = true;
    try {
        const result = await fetchUpdateState();
        // 用户在后台请求期间发起的手动检查优先。
        if (checkInFlight || updateState || statusMessage) return;
        localVersion = result.localVersion;
        updateState = result;
        projectUpdateSurfaces();
    } catch {
        // 未联网或通过 ZIP 安装时，保留手动检查入口，不阻塞启动。
    }
}

async function checkForUpdates() {
    if (checkInFlight || updateInFlight) return;
    autoCheckDone = true;
    checkInFlight = true;
    updateState = null;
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
        statusMessage = error.message?.startsWith('无法') || error.message?.startsWith('本地版本')
            ? error.message : '暂时无法连接更新源，请稍后重试。';
        projectUpdateSurfaces();
        showToast(statusMessage, undefined, 'error');
    } finally {
        checkInFlight = false;
        projectToolsVersion();
    }
}

export async function updateAndReload() {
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
        const info = await updateContext.readVersionInfo();
        const current = resolveUpdateSource(info);
        const { source } = updateState;
        if (!current || current.repository !== source.repository || current.branch !== source.branch
            || info.currentCommitHash !== updateState.current || info.isUpToDate !== false) {
            updateError = '安装来源或版本已变化，请重新检查更新。';
            updateState = null;
            projectUpdateSurfaces();
            return;
        }
        // 只拉取当前安装分支，保持原有远程地址和浅克隆。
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
        updateError = '更新失败，请在酒馆的扩展管理中检查网络、权限和本地改动。';
    } finally {
        updateInFlight = false;
        projectToolsVersion();
    }
}

export function bindUpdateStatusEvents() {
    $(document).off('click', '#blai-tools-version-section [data-update-action="check"]').on('click', '#blai-tools-version-section [data-update-action="check"]', checkForUpdates);
}
