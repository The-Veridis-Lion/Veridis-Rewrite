// Owns bottom Difference-entry layout only. Message tracking and text mutation stay elsewhere.
import { streamingRuntimeState } from '../host/streamingState.js';

const placementClassSelector = '.mes, .swipeRightBlock, .swipe_right, .swipes-counter';

function hasLayoutBox(node) {
    const rect = node?.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
}

function isEffectivelyVisible(node) {
    if (!node) return false;
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
    return (!style || (style.display !== 'none' && style.visibility !== 'hidden'
        && (style.opacity === undefined || (Number(style.opacity) || 0) > 0))) && hasLayoutBox(node);
}

function resolveNativeAnchors(swipeBlock) {
    const arrow = swipeBlock?.querySelector('.swipe_right');
    const counter = swipeBlock?.querySelector('.swipes-counter');
    if (!isEffectivelyVisible(arrow) && !isEffectivelyVisible(counter)) return null;
    const horizontal = hasLayoutBox(counter) ? counter : (hasLayoutBox(arrow) ? arrow : null);
    const vertical = hasLayoutBox(arrow) ? arrow : horizontal;
    return horizontal && vertical ? { horizontal, vertical } : null;
}

function syncBottomOffset(button, anchors, messageNode) {
    const apply = () => {
        if (button.isConnected === false || button.parentElement !== messageNode) return;
        const buttonRect = button.getBoundingClientRect();
        const horizontal = anchors.horizontal.getBoundingClientRect();
        const vertical = anchors.vertical.getBoundingClientRect();
        const hostRect = button.offsetParent?.getBoundingClientRect();
        if (!buttonRect.width || !horizontal.width || !vertical.height || !hostRect) return;
        const right = Math.max(0, hostRect.right - (horizontal.left - 8));
        const bottom = Math.max(0, hostRect.bottom - (vertical.top + vertical.height / 2 + buttonRect.height / 2));
        button.style.setProperty('--blai-diff-swipe-offset', `${right.toFixed(1)}px`);
        button.style.setProperty('--blai-diff-bottom-offset', `${bottom.toFixed(1)}px`);
    };
    apply();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
    else if (typeof setTimeout === 'function') setTimeout(apply, 0);
}

function createBottomButton(index) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'blai-diff-btn blai-diff-btn-bottom fa-solid fa-clock-rotate-left interactable';
    button.title = '改动明细 (尾部触发)';
    button.setAttribute('aria-label', '改动明细');
    button.setAttribute('data-index', String(index));
    return button;
}

export function placeBottomDiffButton({ messageNode, index, shouldShow, showBottomButton }) {
    const swipeBlock = messageNode.querySelector('.swipeRightBlock');
    const existingBottom = messageNode.querySelector('.blai-diff-btn-bottom');
    const row = messageNode.querySelector('.blai-diff-bottom-row');
    if (!swipeBlock || !shouldShow || !showBottomButton) {
        existingBottom?.remove();
        row?.remove();
        return;
    }

    const anchors = resolveNativeAnchors(swipeBlock);
    // Swipe and .mes_block can be siblings in a horizontal flex root. Only the
    // content column can host a full-width row without shrinking the message.
    const contentBlock = !anchors && messageNode.querySelector(':scope > .mes_block');
    let target = messageNode;
    if (contentBlock) {
        target = row || document.createElement('div');
        target.className = 'blai-diff-bottom-row blai-diff-bottom-row--standalone';
        if (target.parentElement !== contentBlock) contentBlock.appendChild(target);
    } else {
        row?.remove();
    }

    const button = existingBottom || createBottomButton(index);
    if (button.parentElement !== target) target.appendChild(button);
    button.setAttribute('data-index', String(index));
    if (anchors) {
        syncBottomOffset(button, anchors, messageNode);
    } else {
        button.style.removeProperty('--blai-diff-swipe-offset');
        button.style.removeProperty('--blai-diff-bottom-offset');
    }
}

export function isPlacementClassMutation(mutation) {
    return mutation?.type === 'attributes'
        && mutation.target?.nodeType === 1
        && mutation.target.matches?.(placementClassSelector) === true;
}

export function shouldDeferDiffNodeProjection() {
    return streamingRuntimeState.isStreamingGeneration === true;
}

export function scheduleDiffReinjectionAfterGeneration(injectDiffButtons) {
    const reinject = () => {
        if (typeof document === 'undefined') return;
        injectDiffButtons();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reinject);
    else if (typeof setTimeout === 'function') setTimeout(reinject, 0);
    else reinject();
}
