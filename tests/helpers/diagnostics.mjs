// Minimal tree for live diagnostics. Text nodes never parse request or log content as HTML.
export function diagnosticList() {
    const ownerDocument = { createElement };
    function createElement(tag) {
        const children = [];
        let text = '', html = '';
        return {
            tagName: tag.toUpperCase(), children, ownerDocument, dataset: {}, open: false,
            get innerHTML() { return html + children.map(child => child.innerHTML).join(''); },
            set innerHTML(value) { this.replaceChildren(); html = value; },
            get textContent() { return text + html.replace(/<[^>]+>/gu, '') + children.map(child => child.textContent).join(''); },
            set textContent(value) { this.replaceChildren(); text = String(value); },
            append(...nodes) { for (const node of nodes) this.insertBefore(node, null); },
            insertBefore(node, before) {
                node.remove();
                children.splice(before ? children.indexOf(before) : children.length, 0, node);
                node.parentNode = this;
            },
            remove() {
                if (!this.parentNode) return;
                const siblings = this.parentNode.children;
                siblings.splice(siblings.indexOf(this), 1);
                this.parentNode = null;
            },
            replaceChildren(...nodes) {
                html = text = '';
                for (const child of [...children]) child.remove();
                this.append(...nodes);
            },
            closest: () => ({ getAttribute: () => 'false' }),
            toggle(open) { this.open = open; this.ontoggle(); return this.children[1].textContent; },
            section(label) {
                const detail = this.children[1].children.find(child =>
                    child.tagName === 'DETAILS' && child.children[0].textContent.includes(label));
                if (!detail) throw new Error('Missing section ' + label);
                return detail;
            },
        };
    }
    return createElement('div');
}
