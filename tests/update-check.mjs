import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initAppContext } from '../src/host/appContext.js';
import { resolveExtensionIdentity } from '../src/host/extensionIdentity.js';
import { extensionName } from '../src/settings/defaults.js';

const repository = 'The-Veridis-Lion/Veridis-Rewrite';
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
const directory = 'Veridis-Rewrite';
const identity = resolveExtensionIdentity('https://localhost/scripts/extensions/third-party/' + directory + '/index.js');

test('release preserves the SillyTavern installation and settings namespace', () => {
    assert.equal(identity.folderName, directory);
    assert.equal(identity.externalId, 'third-party/' + directory);
    assert.equal(extensionName, 'ultimate_purifier_ai_rewrite');
    assert.equal(manifest.homePage, 'https://github.com/' + repository);
});

let sequence = 0;
async function fixture({ localVersion = manifest.version, remoteVersion = manifest.version, remoteSha, localSha, fetchThrows = false } = {}) {
    const api = await import('../src/update/status.js?fixture=' + ++sequence);
    const calls = [];
    globalThis.document = {
        getElementById: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ className: '', textContent: '', style: {}, append() {}, setAttribute() {} }),
    };
    globalThis.location = { reload() { calls.push(['reload']); } };
    initAppContext({
        veridisExtensionFolderName: directory,
        veridisExternalId: identity.externalId,
        readExtensionManifest: async id => {
            assert.equal(id, identity.externalId);
            return { version: localVersion, update_note: '本地说明' };
        },
    });
    globalThis.fetch = async (url) => {
        calls.push([url]);
        if (fetchThrows) throw new Error('network down');
        if (url.includes('raw.githubusercontent.com')) return { ok: true, json: async () => ({ version: remoteVersion, update_note: '远端说明' }) };
        if (url.includes('api.github.com')) return { ok: true, json: async () => ({ object: { sha: remoteSha } }) };
        return { ok: true, json: async () => ({}) };
    };
    await api.initializeUpdateStatus({ isGlobal: true });
    if (localSha) api.setVersionInfo({ currentCommitHash: localSha });
    return { api, calls };
}

test('auto check reads raw manifest once per page session without git source detection', async () => {
    const f = await fixture({ remoteVersion: '9.9.9' });
    await Promise.all([f.api.autoCheckForUpdates(), f.api.autoCheckForUpdates()]);
    assert.deepEqual(f.calls, [
        [`https://raw.githubusercontent.com/${repository}/main/manifest.json`],
    ]);
});

test('same version with matching commit sha stays latest and skips extra ref request', async () => {
    const sha = 'a'.repeat(40);
    const f = await fixture({ remoteVersion: manifest.version, localSha: sha, remoteSha: sha });
    await f.api.autoCheckForUpdates();
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[1][0], `https://api.github.com/repos/${repository}/git/ref/heads/main`);
});

test('same version with different commit sha reports a minor fix update', async () => {
    const f = await fixture({ remoteVersion: manifest.version, localSha: 'a'.repeat(40), remoteSha: 'b'.repeat(40) });
    await f.api.autoCheckForUpdates();
    assert.equal(f.calls.length, 2);
});

test('silent auto-check failure leaves manual check available', async () => {
    const f = await fixture({ fetchThrows: true });
    await f.api.autoCheckForUpdates();
    assert.equal(f.calls.length, 1);
    assert.equal(typeof f.api.bindUpdateStatusEvents, 'function');
});
