// Owns modal/workspace focus management, Escape/backdrop dismissal and background scroll locking.
import { dismissInlineHelp } from './inlineHelp.js';
import { bindLukerBackHandler } from '../integrations/luker.js';

const focusableSelector = [
    'a[href]',
    'details > summary:first-of-type',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

const modalStack = [];
let globalHandlersBound = false;
let releaseBackHandler;

function toElement(root) {
    if (!root) return null;
    if (typeof root === 'string') return document.querySelector(root);
    if (root instanceof Element) return root;
    if (root[0] instanceof Element) return root[0];
    return null;
}

function isOpen(element) {
    return modalStack.some((entry) => entry.element === element);
}

function isVisible(element) {
    return element.getClientRects().length > 0;
}

function getFocusableElements(element) {
    return Array.from(element.querySelectorAll(focusableSelector))
        .filter((candidate) => candidate.tabIndex !== -1 && isVisible(candidate));
}

function focusElement(element) {
    try {
        element.focus({ preventScroll: true });
    } catch (_err) {
        element.focus();
    }
}

function hideElement(element) {
    if (element.classList.contains('blai-modal-shell')) {
        element.classList.remove('blai-is-open');
        element.style.display = '';
        return;
    }
    element.style.display = 'none';
}

function closeEntry(entry, { restoreFocus = true } = {}) {
    dismissInlineHelp(entry.element);
    entry.hide(entry.element);
    entry.element.setAttribute('aria-hidden', 'true');
    entry.element.removeEventListener('click', entry.handleBackdropClick);
    entry.onDispose?.();
    const previousFocus = entry.previousFocus;
    if (restoreFocus && previousFocus && previousFocus.isConnected) {
        focusElement(previousFocus);
    }
}

function syncGlobalState() {
    if (modalStack.length > 0) {
        document.body.classList.add('blai-modal-open');
        if (!globalHandlersBound) {
            document.addEventListener('keydown', handleGlobalKeydown, true);
            releaseBackHandler = bindLukerBackHandler(handleNativeBack);
            globalHandlersBound = true;
        }
        return;
    }
    document.body.classList.remove('blai-modal-open');
    if (globalHandlersBound) {
        document.removeEventListener('keydown', handleGlobalKeydown, true);
        releaseBackHandler?.();
        releaseBackHandler = undefined;
        globalHandlersBound = false;
    }
}

function requestClose(entry) {
    const onRequestClose = entry.onRequestClose || entry.onClose;
    if (typeof onRequestClose === 'function') {
        // A guarded editor may stay open after its discard dialog is cancelled.
        if (!entry.guardClose) {
            entry.onRequestClose = null;
            entry.onClose = null;
        }
        onRequestClose();
        return;
    }
    closeModal(entry.element);
}

function handleNativeBack() {
    const entry = modalStack.at(-1);
    if (!entry || document.querySelector('dialog[open]')) return false;
    const tour = document.getElementById('blai-tour-layer');
    if (tour) tour.dispatchEvent(new Event('cancel'));
    else if (!dismissInlineHelp(entry.element)) requestClose(entry);
    return true;
}

function handleGlobalKeydown(event) {
    const entry = modalStack[modalStack.length - 1];
    if (!entry) return;
    const { key, ctrlKey, altKey, shiftKey } = event;
    const composing = event.isComposing || event.keyCode === 229;
    // Both hosts listen on document in the bubble phase. Leave native text
    // editing, selection and IME defaults intact while isolating chat actions.
    const isolate = (key === 'Enter' && (composing || ctrlKey || altKey || document.activeElement?.id === 'send_textarea'))
        || (composing && key === 'Escape')
        || ((key === 'ArrowLeft' || key === 'ArrowRight') && !ctrlKey && !altKey && !shiftKey && !event.metaKey)
        || key === 'ArrowUp' || (key === 'ArrowDown' && ctrlKey && shiftKey);
    if (!isolate && key !== 'Escape' && key !== 'Tab') return;
    if (document.querySelector('dialog[open]')) return;
    if (isolate) {
        event.stopImmediatePropagation();
        return;
    }
    if (document.getElementById('blai-tour-layer')) return;
    if (key === 'Escape') {
        if (event.target?.hasAttribute?.('data-blai-local-escape')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat && !dismissInlineHelp(entry.element)) requestClose(entry);
        return;
    }
    const focusables = getFocusableElements(entry.element);
    if (focusables.length === 0) {
        event.preventDefault();
        return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!entry.element.contains(active)) {
        event.preventDefault();
        focusElement(event.shiftKey ? last : first);
        return;
    }
    if (!focusables.includes(active)) {
        event.preventDefault();
        focusElement(event.shiftKey ? last : first);
        return;
    }
    if (event.shiftKey && active === first) {
        event.preventDefault();
        focusElement(last);
    } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        focusElement(first);
    }
}

function resolveInitialFocus(element, focusSelector) {
    if (focusSelector) {
        const target = typeof focusSelector === 'string'
            ? element.querySelector(focusSelector)
            : toElement(focusSelector);
        if (target && isVisible(target)) return target;
    }
    const [first] = getFocusableElements(element);
    return first || element;
}

export function openModal(root, options = {}) {
    const element = toElement(root);
    if (!element) return;
    if (isOpen(element)) {
        const target = resolveInitialFocus(element, options.focusSelector);
        if (target) focusElement(target);
        return;
    }

    const isShell = element.classList.contains('blai-modal-shell');
    const entry = {
        element,
        previousFocus: document.activeElement instanceof Element ? document.activeElement : null,
        onClose: typeof options.onClose === 'function' ? options.onClose : null,
        guardClose: options.guardClose === true,
        onRequestClose: typeof options.onRequestClose === 'function' ? options.onRequestClose : null,
        onDispose: options.onDispose,
        hide: options.hide || hideElement,
        closeOnBackdrop: options.closeOnBackdrop !== false,
        focusSelector: options.focusSelector,
        display: options.display || 'flex',
        handleBackdropClick: null,
    };

    if (isShell) {
        element.style.display = '';
        element.classList.add('blai-is-open');
    } else {
        element.style.display = entry.display;
    }
    element.setAttribute('aria-hidden', 'false');

    if (entry.closeOnBackdrop) {
        entry.handleBackdropClick = (event) => {
            if (event.target === element) requestClose(entry);
        };
        element.addEventListener('click', entry.handleBackdropClick);
    }

    modalStack.push(entry);
    syncGlobalState();

    const target = resolveInitialFocus(element, entry.focusSelector);
    if (target) {
        window.setTimeout(() => {
            if (modalStack.at(-1) === entry && !document.getElementById('blai-tour-layer')
                && !document.querySelector('dialog[open]')) focusElement(target);
        }, 0);
    }
}

export function closeModal(root, options = {}) {
    const element = toElement(root);
    if (!element) return;
    const index = modalStack.findIndex((entry) => entry.element === element);
    if (index === -1) {
        hideElement(element);
        element.setAttribute('aria-hidden', 'true');
        return;
    }
    const [entry] = modalStack.splice(index, 1);
    closeEntry(entry, options);
    syncGlobalState();
}

export function closeAllModals(options = {}) {
    while (modalStack.length > 0) {
        closeModal(modalStack[modalStack.length - 1].element, options);
    }
}

export function isModalOpen(root) {
    const element = toElement(root);
    return Boolean(element) && isOpen(element);
}

export function resetModalState() {
    while (modalStack.length) closeEntry(modalStack.pop(), { restoreFocus: false });
    syncGlobalState();
}
