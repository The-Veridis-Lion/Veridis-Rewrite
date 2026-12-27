// Owns shared inline help for controls with stable, plugin-owned IDs.
export function renderInlineHelpButton(id, label) {
    return `<button id="${id}-toggle" class="blai-deep-clean-help-toggle" type="button" aria-label="${label}说明" aria-expanded="false" aria-controls="${id}">
        <i class="fas fa-circle-question" aria-hidden="true"></i>
    </button>`;
}

export function bindInlineHelpSlots(prefix, entries) {
    for (const [name, label] of entries) {
        const id = prefix + name + '-help';
        const slot = document.getElementById(id + '-slot');
        if (slot) slot.innerHTML = renderInlineHelpButton(id, label);
        bindInlineHelp(id);
    }
}

// A mouse preview lasts until pointer leave. An explicit click keeps the help
// open until the next click, focus change or Escape, including on touch screens.
export function bindInlineHelp(id) {
    const help = '#' + id;
    const toggle = help + '-toggle';
    const showHelp = (button, visible) => {
        $(button).attr('aria-expanded', String(visible));
        $(help).prop('hidden', !visible);
        if (!visible) $(button).removeAttr('data-blai-local-escape');
    };
    $(document).off('pointerenter', toggle).on('pointerenter', toggle, function(event) {
        if (event.pointerType === 'mouse') showHelp(this, true);
    });
    $(document).off('pointerleave', toggle).on('pointerleave', toggle, function() {
        if (this.getAttribute('data-blai-local-escape') === null) showHelp(this, false);
    });
    $(document).off('click', toggle).on('click', toggle, function() {
        const pin = this.getAttribute('data-blai-local-escape') === null;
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
