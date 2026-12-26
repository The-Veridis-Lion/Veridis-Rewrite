import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initAppContext } from '../src/host/appContext.js';
import { resolveExtensionIdentity } from '../src/host/extensionIdentity.js';
import { extensionName } from '../src/settings/defaults.js';
import { compareBuildVersions, resolveUpdateSource } from '../src/update/status.js';

const repository = 'The-Veridis-Lion/Veridis-Rewrite';
const installed = {
    remoteUrl: 'https://github.com/' + repository + '.git',
    currentBranchName: 'main',
    currentCommitHash: 'a'.repeat(40),
    isUpToDate: false,
};
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
const directory = 'Veridis-Rewrite';
const identity = resolveExtensionIdentity('https://localhost/scripts/extensions/third-party/' + directory + '/index.js');

test('release preserves the SillyTavern installation and settings namespace', () => {
    assert.equal(identity.folderName, directory);
    assert.equal(identity.externalId, 'third-party/' + directory);
    assert.equal(extensionName, 'ultimate_purifier_ai_rewrite');
    assert.equal(manifest.homePage, 'https://github.com/' + repository);
    assert.equal(compareBuildVersions(manifest.version, '3.5.0-fix.37'), 1);
    assert.equal(compareBuildVersions('3.5.0-fix.37', '3.5'), 1);
    assert.equal(compareBuildVersions('3.5.0-fix.36', '3.5.0-fix.37'), -1);
    assert.equal(compareBuildVersions('3.10', '3.9'), 1);
});

test('source follows the installed GitHub checkout, including SSH and renamed local copies', () => {
    for (const remoteUrl of [installed.remoteUrl, 'https://github.com/' + repository,
        'git@github.com:' + repository + '.git', 'https://owner@github.com/' + repository + '.git']) {
        assert.deepEqual(resolveUpdateSource({ ...installed, remoteUrl }), { repository, branch: 'main' });
    }
    assert.equal(resolveUpdateSource({}), null);
    for (const info of [{ currentBranchName: 'HEAD' }, { currentBranchName: '../main' },
        { currentBranchName: '' }, { remoteUrl: 'https://example.com/org/repo' }]) {
        assert.equal(resolveUpdateSource({ ...installed, ...info }), null);
    }
});

let sequence = 0;
async function fixture({ info = installed, remoteVersion = manifest.version, localVersion = '3.5.0-fix.37', global = false } = {}) {
    const api = await import('../src/update/status.js?fixture=' + ++sequence);
    const calls = [];
    let current = info;
    let reloads = 0;
    globalThis.document = { getElementById: () => null, querySelectorAll: () => [] };
    globalThis.location = { reload() { reloads++; } };
    initAppContext({
        veridisExtensionFolderName: directory,
        veridisExternalId: identity.externalId,
        readExtensionManifest: async id => {
            assert.equal(id, identity.externalId);
            return { version: localVersion };
        },
        getSillyTavernContext: () => ({ getRequestHeaders: () => ({}) }),
    });
    globalThis.fetch = async (url, options) => {
        calls.push([url, options?.body && JSON.parse(options.body)]);
        return { ok: true, json: async () => ({ version: remoteVersion }) };
    };
    await api.initializeUpdateStatus({
        isGlobal: global,
        readVersionInfo: async () => { calls.push(['version']); return current; },
    });
    return { api, calls, setInfo(info) { current = info; }, reloads: () => reloads };
}

test('one background check, verify again before pull, no branch switch or unshallow', async () => {
    const f = await fixture({ global: true });
    assert.equal(f.calls.length, 0);
    await Promise.all([f.api.autoCheckForUpdates(), f.api.autoCheckForUpdates()]);
    assert.equal(f.reloads(), 0);
    await Promise.all([f.api.updateAndReload(), f.api.updateAndReload()]);
    assert.deepEqual(f.calls, [
        ['version'],
        ['https://raw.githubusercontent.com/' + repository + '/refs/heads/main/manifest.json', undefined],
        ['version'],
        ['/api/extensions/update', { extensionName: directory, global: true }],
    ]);
    assert.equal(f.reloads(), 1);
});

test('up-to-date checkout needs no GitHub metadata request and does not reload', async () => {
    const f = await fixture({ info: { ...installed, isUpToDate: true } });
    await f.api.autoCheckForUpdates();
    await f.api.updateAndReload();
    assert.deepEqual(f.calls, [['version']]);
    assert.equal(f.reloads(), 0);
});

test('same-version fixes follow the installed fork and branch', async () => {
    const f = await fixture({ localVersion: manifest.version,
        info: { ...installed, remoteUrl: 'https://github.com/owner/fork', currentBranchName: 'fix/my-branch' } });
    assert.equal((await f.api.fetchUpdateState()).kind, 'minor');
    assert.equal(f.calls[1][0], 'https://raw.githubusercontent.com/owner/fork/refs/heads/fix/my-branch/manifest.json');
});

test('unknown installation, missing Git data and older remote never offer a pull', async () => {
    for (const options of [{ info: null }, { info: {} }, { info: { ...installed, currentCommitHash: '' } },
        { remoteVersion: '3.5' }, { remoteVersion: 'unknown' }]) {
        const f = await fixture(options);
        await assert.rejects(f.api.fetchUpdateState());
        await f.api.autoCheckForUpdates();
        await f.api.updateAndReload();
        assert.equal(f.calls.some(([url]) => url.startsWith('/api/')), false);
        assert.equal(f.reloads(), 0);
    }
});

test('changing repository, branch or revision invalidates a pending update', async () => {
    for (const change of [{ remoteUrl: 'https://github.com/owner/fork' }, { currentBranchName: 'release-3.5' },
        { currentCommitHash: 'b'.repeat(40) }, { isUpToDate: true }]) {
        const f = await fixture();
        await f.api.autoCheckForUpdates();
        f.setInfo({ ...installed, ...change });
        await f.api.updateAndReload();
        assert.equal(f.calls.some(([url]) => url.startsWith('/api/')), false);
        assert.equal(f.reloads(), 0);
    }
});
