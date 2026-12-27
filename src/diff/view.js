import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { getMessageDomNode, resolveMessageIndexFromDomNode, isTrackableMessageDomNode } from '../dom/message.js';
import { isAssistantMessage, getLatestTrackableDiffIndices, shouldShowDiffEntry } from './tracking.js';
import { placeBottomDiffButton } from './bottomEntryPlacement.js';

// Owns only live Diff-button DOM projection; visibility comes from tracking and settings.
export function ensureMessageDiffButton(index, messageNode, trackedSet) {
    if (!messageNode || !Number.isInteger(index) || index < 0) return;
    const { chat, extension_settings } = getAppContext();
    const msg = Array.isArray(chat) ? chat[index] : null;

    if (!isAssistantMessage(msg) || !isTrackableMessageDomNode(messageNode)
        || resolveMessageIndexFromDomNode(messageNode) !== index) {
        messageNode.querySelectorAll?.('.blai-diff-btn, .blai-diff-bottom-row').forEach(node => node.remove());
        return;
    }

    const isTopInExtra = extension_settings[extensionName]?.diffButtonInExtraMenu === true;
    const showBottomButton = extension_settings[extensionName]?.showBottomDiffButton !== false;
    const shouldShow = shouldShowDiffEntry(index, trackedSet);

    const buttonArea = messageNode.querySelector('.mes_buttons');
    if (buttonArea) {
        let existing = buttonArea.querySelector('.blai-diff-btn-top');
        const extraMenu = buttonArea.querySelector('.extraMesButtons');
        const targetContainer = (isTopInExtra && extraMenu) ? extraMenu : buttonArea;

        if (existing && existing.parentElement !== targetContainer) {
            existing.remove();
            existing = null;
        }

        if (!shouldShow) {
            if (existing) existing.remove();
        } else if (!existing) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mes_button blai-diff-btn blai-diff-btn-top fa-solid fa-clock-rotate-left interactable';
            button.title = '改动明细';
            button.setAttribute('aria-label', '改动明细');
            button.setAttribute('data-index', String(index));

            if (isTopInExtra && extraMenu) {
                extraMenu.appendChild(button);
            } else {
                const editBtn = buttonArea.querySelector('.mes_edit');
                if (editBtn) buttonArea.insertBefore(button, editBtn);
                else buttonArea.appendChild(button);
            }
        } else {
            existing.setAttribute('data-index', String(index));
        }
    }

    placeBottomDiffButton({ messageNode, index, shouldShow, showBottomButton });
}

function cleanupStrayDiffButtons(trackedSet) {
    // Visit buttons before their containing rows in a single document scan.
    const entries = document.querySelectorAll('.blai-diff-btn[data-index], .blai-diff-bottom-row');
    for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry.classList.contains('blai-diff-bottom-row')) {
            if (!entry.children.length) entry.remove();
            continue;
        }
        const index = Number(entry.getAttribute('data-index'));
        const mesNode = entry.closest('.mes');
        const nodeIndex = resolveMessageIndexFromDomNode(mesNode);
        if (!trackedSet.has(index) || nodeIndex !== index || !isTrackableMessageDomNode(mesNode)) entry.remove();
    }
}

/**
 * 仅对最新 N 条可追踪消息定向注入差异按钮。
 * @param {number[]} [targetIndices=[]] 可选的定向消息索引。
 * @returns {void}
 */
export function injectDiffButtons(targetIndices = []) {
    const latest = getLatestTrackableDiffIndices();
    const latestSet = new Set(latest);

    const indices = Array.isArray(targetIndices) && targetIndices.length > 0
        ? [...new Set(targetIndices.filter(index => latestSet.has(index)))]
        : latest;

    cleanupStrayDiffButtons(latestSet);
    for (const index of indices) {
        const node = getMessageDomNode(index);
        if (node) ensureMessageDiffButton(index, node, latestSet);
    }
}
