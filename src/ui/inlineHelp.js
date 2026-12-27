// Owns shared inline help for controls with stable, plugin-owned IDs.
export function renderInlineHelpButton(id, label) {
    return `<button id="${id}-toggle" class="blai-inline-help-toggle" type="button" aria-label="${label}说明" aria-expanded="false" aria-controls="${id}">
        <i class="fas fa-circle-question" aria-hidden="true"></i>
    </button>`;
}

export function bindInlineHelpSlots(prefix, entries) {
    for (const [name, label] of entries) {
        const id = prefix + name + '-help';
        const slot = document.getElementById(id + '-slot');
        if (!slot) continue;
        slot.innerHTML = renderInlineHelpButton(id, label);
        $('#' + id).prop('hidden', true);
        bindInlineHelp(id);
    }
}

// Read the current DOM, not a cached button from before a workspace redraw.
const openSelector = '.blai-inline-help-toggle[aria-expanded="true"]';

function isPinned(button) {
    return button.getAttribute('data-blai-local-escape') !== null;
}

function hideHelp(button, id) {
    $(button).attr('aria-expanded', 'false');
    if ($(button).attr('data-blai-local-escape') != null) $(button).removeAttr('data-blai-local-escape');
    $('#' + id).prop('hidden', true);
}

export function dismissInlineHelp(root) {
    const button = root?.querySelector?.(openSelector);
    if (!button) return false;
    const id = $(button).attr('aria-controls');
    if (!id) return false;
    hideHelp(button, id);
    return true;
}

// A mouse preview lasts until pointer leave. An explicit click keeps the help
// open until the next click, focus change or Escape, including on touch screens.
export function bindInlineHelp(id) {
    const help = '#' + id;
    const toggle = help + '-toggle';
    const showHelp = (button, visible) => {
        if (!visible) return hideHelp(button, id);
        const open = document.querySelector?.(openSelector);
        if (open && open !== button) {
            if (isPinned(open) && !isPinned(button)) return;
            hideHelp(open, open.getAttribute('aria-controls'));
        }
        $(button).attr('aria-expanded', 'true');
        $(help).prop('hidden', false);
    };
    $(document).off('pointerenter', toggle).on('pointerenter', toggle, function(event) {
        if (event.pointerType === 'mouse') showHelp(this, true);
    });
    $(document).off('pointerleave', toggle).on('pointerleave', toggle, function() {
        if (!isPinned(this)) showHelp(this, false);
    });
    $(document).off('click', toggle).on('click', toggle, function() {
        const pin = !isPinned(this);
        if (pin) {
            this.focus({ preventScroll: true });
            $(this).attr('data-blai-local-escape', '');
        }
        showHelp(this, pin);
    });
    $(document).off('focusout', toggle).on('focusout', toggle, function() {
        showHelp(this, false);
    });
    $(document).off('keydown', toggle).on('keydown', toggle, function(event) {
        if (event.key !== 'Escape' || this.getAttribute('aria-expanded') !== 'true') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        showHelp(this, false);
    });
}
