/** 负责宿主 DOM 观察、Diff 按钮投影与聊天输入框改写。最终消息文本不在此处改写。 */
import { getAppContext } from '../host/appContext.js';
import { shouldDeferNodeProjection, isPlacementClassMutation, placementMessageNode } from '../diff/bottomEntryPlacement.js';
import { programRuntimeState } from '../rules/state.js';
import { applyScopedReplacements, buildProcessors } from '../rules/engine.js';
import { isAllowedChatInputElement, isProtectedNode } from './protection.js';
import { syncPersonaDescriptionProtectionControl } from '../ui/personaProtection.js';
import { getLatestTrackableDiffIndices, isAssistantMessage } from '../diff/tracking.js';
import { resolveMessageIndexFromDomNode } from './message.js';

let isPurifying = false;

export function initPersonaProtectionObserver() {
    syncPersonaDescriptionProtectionControl();
    const personaProtectionIntervalId = setInterval(syncPersonaDescriptionProtectionControl, 1000);
    window.addEventListener('beforeunload', () => clearInterval(personaProtectionIntervalId), { once: true });
}

function collectMessageNodes(node, bucket) {
    if (!node || node.nodeType !== 1) return;
    if (node.matches?.('.mes')) bucket.push(node);
    node.querySelectorAll?.('.mes').forEach((mes) => bucket.push(mes));
}

function collectDiffButtonIndex(messageNode, retainedDiffIndices, touchedMessageIndices) {
    const { chat } = getAppContext();
    const index = resolveMessageIndexFromDomNode(messageNode);
    if (index < 0 || !Array.isArray(chat) || !isAssistantMessage(chat[index])) return -1;
    if (!retainedDiffIndices.has(index) || touchedMessageIndices.has(index)) return -1;
    touchedMessageIndices.add(index);
    return index;
}

export function initDomObserver({ injectDiffButtons }) {
    const chatObserver = new MutationObserver((mutations) => {
        if (isPurifying) return;
        // 流式生成期间只放行尾部入口的定位类变化，新增节点的常规投影仍等生成结束；
        // 具体判定与三态定位都集中在 diff/bottomEntryPlacement.js。
        const placementOnly = shouldDeferNodeProjection();

        // 普通流式文本变动无需查聊天记录，也无需安排一次空的按钮刷新。
        let retainedDiffIndices;
        const touchedMessageIndices = new Set();
        isPurifying = true;
        try {
            for (let mi = 0; mi < mutations.length; mi++) {
                const m = mutations[mi];
                if (!placementOnly) {
                    for (let ni = 0; ni < m.addedNodes.length; ni++) {
                        const node = m.addedNodes[ni];
                        if (node.nodeType === 1) {
                            const messageNodes = [];
                            collectMessageNodes(node, messageNodes);
                            messageNodes.forEach((mesNode) => {
                                retainedDiffIndices ??= new Set(getLatestTrackableDiffIndices());
                                collectDiffButtonIndex(mesNode, retainedDiffIndices, touchedMessageIndices);
                            });
                        }
                    }
                }
                // 宿主用 .mes / .swipeRightBlock 上的 class 控制原生尾部行显隐；
                // 判定由定位模块统一给出，尾部入口才能在新/旧对话间切换独立行与同排。
                if (isPlacementClassMutation(m)) {
                    const mesNode = placementMessageNode(m);
                    retainedDiffIndices ??= new Set(getLatestTrackableDiffIndices());
                    collectDiffButtonIndex(mesNode, retainedDiffIndices, touchedMessageIndices);
                }
            }
        } finally {
            chatObserver.takeRecords();
            if (touchedMessageIndices.size) injectDiffButtons([...touchedMessageIndices]);
            isPurifying = false;
        }
    });

    const chatEl = document.getElementById('chat');
    if (chatEl) chatObserver.observe(chatEl, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class'],
    });

    // body 上的 swipeAllMessages / hideAllSwipeButtons 会整体改变原生尾部行可见性；
    // 只有这两个开关变化时才重投一次，避免普通 body class 抖动带来无意义刷新。
    let lastSwipeFlags = '';
    const readSwipeFlags = () => [
        document.body.classList.contains('swipeAllMessages'),
        document.body.classList.contains('hideAllSwipeButtons'),
    ].join('|');
    lastSwipeFlags = readSwipeFlags();
    const bodyObserver = new MutationObserver(() => {
        const nextFlags = readSwipeFlags();
        if (nextFlags === lastSwipeFlags) return;
        lastSwipeFlags = nextFlags;
        injectDiffButtons();
    });
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    let currentTheaterShadow = null;
    const theaterIntervalId = setInterval(() => {
        const theaterHost = document.querySelector('#t-output-content .t-shadow-host');
        if (theaterHost && theaterHost.shadowRoot) {
            if (currentTheaterShadow !== theaterHost) {
                chatObserver.observe(theaterHost.shadowRoot, { childList: true, subtree: true, characterData: true });
                currentTheaterShadow = theaterHost;
            }
        } else {
            currentTheaterShadow = null;
        }
    }, 800);
    window.addEventListener('beforeunload', () => {
        clearInterval(theaterIntervalId);
        bodyObserver.disconnect();
    }, { once: true });

    document.addEventListener('input', (e) => {
        const el = e.target;
        if (!isAllowedChatInputElement(el) || isProtectedNode(el)) return;
        buildProcessors();
        if (programRuntimeState.activeProcessors.length === 0) return;
        const originalVal = el.value || '';
        const cleanedVal = applyScopedReplacements(originalVal);
        if (originalVal !== cleanedVal) {
            const start = el.selectionStart;
            isPurifying = true;
            try {
                el.value = cleanedVal;
                try { el.setSelectionRange(start, start); } catch (err) {}
            } finally {
                isPurifying = false;
            }
        }
    }, true);
}
