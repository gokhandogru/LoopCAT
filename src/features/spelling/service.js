import { createPackRepository } from "./repository.js";
import { startSpellingClient } from "./client.js";
import { acceptedWords, canonical, findMisspellings, resolveDictionary } from "./rules.js";
import { spellingSnapshot, spellingWords } from "../assignments/assignment-spelling.js";
import {
  verifySpellingPack,
  verifySpellingCatalog,
  downloadSpellingCatalog,
  downloadSpellingPack,
  SPELLING_SOURCE,
  SPELLING_PACK_LIMIT,
  isSpellingWithdrawn
} from "./distribution.js";

const unchecked = () => ({ status: "unchecked", findings: [], done: 0, total: 0 });
function channelForBrowser() {
  try {
    return new BroadcastChannel("loopcat-spelling-v1");
  } catch {
    return null;
  }
}
export function createSpellingService(options) {
  const { session, saveProject, targetTags, notify, createClient = startSpellingClient } = options;
  const source =
    options.source ??
    (globalThis.LoopCATProductionAssets?.spellingSource ||
      SPELLING_SOURCE ||
      (/^https?:$/.test(globalThis.location?.protocol) ? "./spelling/" : ""));
  const project = session.getProject,
    segments = session.getSegments;
  let repo, context, selection, client, loaded, loading, projectId, preference;
  let epoch = 0,
    runId = 0,
    scanState = unchecked(),
    error = null;
  let ignored = new Map();
  const ready = (
    options.repository
      ? Promise.resolve(options.repository)
      : createPackRepository({
          channel: channelForBrowser(),
          onChange: (e) => {
            if (e) failure(e);
            else void sync(true);
          }
        })
  )
    .then((value) => {
      repo = value;
      return sync(true);
    })
    .catch(failure);

  function invalidate(status = "unchecked") {
    runId++;
    scanState = { ...unchecked(), status };
  }
  function stop() {
    client?.stop();
    client = null;
    loaded = null;
    context = null;
  }
  function failure(e) {
    if (e?.name === "AbortError") return;
    epoch++;
    loading = null;
    stop();
    invalidate("failed");
    error = e?.message || String(e);
    notify();
  }
  function lang() {
    return selection?.locale.split("-")[0] || "";
  }
  function snapshot() {
    return spellingSnapshot(project()?.spelling);
  }
  function view() {
    return {
      project: project(),
      selection,
      catalog: repo?.catalog,
      installed: repo?.installed() || [],
      personal: repo?.words(lang()) || [],
      current: context?.locale,
      status: error ? "failed" : loading ? "loading" : selection?.status,
      epoch,
      scan: scanState,
      error,
      source,
      language: lang()
    };
  }
  function sync(force = false) {
    const p = project(),
      id = p?.id,
      target = canonical(options.target ? options.target() : p?.targetLang);
    if (!repo) return;
    const token = [id, target, p?.spelling?.packId, p?.spelling?.locale, JSON.stringify(p?.spelling?.words)].join("|");
    if (!force && preference === token) return loading;
    preference = token;
    if (id !== projectId) ignored = new Map();
    projectId = id;
    const serial = ++epoch;
    context = null;
    loading = null;
    error = null;
    invalidate();
    try {
      const choice = snapshot();
      selection = resolveDictionary(target, choice, repo.catalog, repo.installed());
      const item = selection.active;
      if (!p || !item) {
        stop();
        notify();
        return;
      }
      const locale =
        choice.packId === item.id && item.locales.includes(choice.locale)
          ? choice.locale
          : item.locales.find((l) => l === target) || item.locales[0];
      const activate = () => {
        context = { client, locale, accepted: acceptedWords(repo.words(lang()), choice.words), ignored, targetTags };
        loading = null;
        notify();
      };
      if (loaded === item.sha256) {
        activate();
        return;
      }
      stop();
      loading = (async () => {
        const bytes = await repo.bytes(item.id);
        const verified = await verifySpellingPack(bytes, repo.catalog.checkpoint, item, options.trustedRoot);
        if (serial !== epoch) return;
        client = createClient();
        await client.load(verified);
        if (serial !== epoch) return;
        loaded = item.sha256;
        activate();
      })().catch((e) => {
        if (serial === epoch) {
          loading = null;
          failure(e);
        }
      });
      notify();
      return loading;
    } catch (e) {
      selection = null;
      failure(e);
    }
  }

  async function install(data, expected = null, signal = undefined) {
    await ready;
    signal?.throwIfAborted();
    if (data?.size > SPELLING_PACK_LIMIT) throw Error("Dictionary exceeds the size limit.");
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const pack = await verifySpellingPack(bytes, repo.catalog.checkpoint, expected, options.trustedRoot);
    const { aff, dic, notices: _notices, ...item } = pack;
    signal?.throwIfAborted();
    // Open a candidate before replacing a usable pack. A failure leaves the
    // old bytes and the active worker untouched.
    const probe = createClient();
    const cancelProbe = () => probe.stop();
    signal?.addEventListener("abort", cancelProbe, { once: true });
    try {
      await probe.load({ aff, dic });
    } finally {
      probe.stop();
      signal?.removeEventListener("abort", cancelProbe);
    }
    signal?.throwIfAborted();
    const persistent = await repo.install(item, bytes);
    await sync(true);
    return { item, persistent };
  }

  async function refresh(file = null, transfer = { signal: undefined }) {
    await ready;
    const next = file
      ? await verifySpellingCatalog(file, repo.catalog.checkpoint, options.trustedRoot)
      : await downloadSpellingCatalog(repo.catalog.checkpoint, source, transfer);
    transfer.signal?.throwIfAborted();
    await repo.update(next);
    await sync(true);
  }

  async function choose(item) {
    const p = project();
    if (!p || !selection?.options.some((i) => i.id === item.id)) throw Error("Dictionary does not match this project.");
    const locale = item.locales.find((l) => l === selection.locale) || item.locales[0];
    await saveProject({ ...p, spelling: { ...snapshot(), locale, packId: item.id } });
    await sync();
  }
  async function word(scope, value, remove = false) {
    const p = project(),
      code = lang();
    if (!p || !code) throw Error("Select a project first.");
    const [term] = spellingWords([value]);
    const settings = snapshot(),
      personal = scope === "personal";
    const list = personal ? repo.words(code) : settings.words;
    const next = remove ? list.filter((w) => w !== term) : spellingWords([...new Set([...list, term])]);
    let stored = true;
    if (personal) stored = await repo.setWords(code, next);
    else await saveProject({ ...p, spelling: { ...settings, words: next } });
    await sync(personal);
    return stored;
  }
  function ignoreOnce({ text, index, start }) {
    const segment = segments()[index];
    if (!segment || segment.target !== text) return;
    const prior = ignored.get(segment.id);
    const positions = prior?.text === text ? prior.positions : new Set();
    positions.add(start);
    ignored.set(segment.id, { text, positions });
    invalidate("changed");
    notify();
  }
  function change(index) {
    const segment = segments()[index];
    if (segment) ignored.delete(segment.id);
    if (scanState.status !== "unchecked" && scanState.status !== "changed") {
      invalidate("changed");
      notify(false);
    }
  }
  async function check({ text, index }) {
    const segment = segments()[index],
      active = context;
    if (!segment || !active) return [];
    try {
      const [issues] = await findMisspellings([{ segment, text }], active);
      return context === active ? issues : [];
    } catch (e) {
      if (context === active) failure(e);
      return [];
    }
  }
  async function scan() {
    const initial = project()?.id;
    await ready;
    await sync();
    const active = context;
    if (!active || !initial || project()?.id !== initial) return unchecked();
    const ticket = ++runId;
    const all = segments()
      .map((segment, index) => ({ segment, index, text: segment.target || "" }))
      .filter((row) => row.text.trim());
    const total = all.length,
      findings = [];
    scanState = { status: "running", done: 0, total, findings: [] };
    notify(false);
    try {
      for (let i = 0; i < total;) {
        if (ticket !== runId || context !== active) return unchecked();
        const batch = all.slice(i, i + 32);
        const results = await findMisspellings(batch, active);
        if (ticket !== runId || context !== active) return unchecked();
        for (const [j, row] of batch.entries()) {
          for (const issue of results[j])
            findings.push({
              ...issue,
              segmentId: row.segment.id,
              index: row.index,
              documentName: row.segment.documentName || "",
              text: row.text
            });
        }
        i += batch.length;
        scanState.done = i;
        notify(false);
        if (i < total)
          await new Promise((resolve) => {
            setTimeout(resolve, 0);
          });
      }
      if (ticket !== runId || active !== context) return unchecked();
      if (
        all.some(
          ({ index, text, segment }) => segments()[index]?.target !== text || segments()[index]?.id !== segment.id
        )
      ) {
        invalidate("changed");
        notify(false);
        return unchecked();
      }
      scanState = { status: "complete", done: total, total, findings };
      notify(false);
      return scanState;
    } catch (e) {
      if (ticket === runId) failure(e);
      return unchecked();
    }
  }
  function cancel() {
    invalidate("cancelled");
    notify(false);
  }
  async function packFile(item) {
    await ready;
    if (isSpellingWithdrawn(item, repo.catalog.checkpoint)) throw Error("Dictionary withdrawn.");
    const bytes = await repo.bytes(item.id);
    return verifySpellingPack(bytes, repo.catalog.checkpoint, item, options.trustedRoot);
  }
  async function download(item, transfer = {}) {
    await ready;
    if (repo.installed().some((i) => i.sha256 === item.sha256)) {
      const bytes = await repo.bytes(item.id);
      await verifySpellingPack(bytes, repo.catalog.checkpoint, item, options.trustedRoot);
      return bytes;
    }
    return downloadSpellingPack(item, repo.catalog.checkpoint, source, transfer);
  }
  async function remove(id) {
    await repo.remove(id);
    await sync(true);
  }
  function destroy() {
    epoch++;
    runId++;
    stop();
    repo?.close();
  }
  return {
    ready,
    get epoch() {
      return epoch;
    },
    view,
    sync,
    install,
    refresh,
    choose,
    word,
    ignoreOnce,
    change,
    check,
    scan,
    cancel,
    packFile,
    download,
    remove,
    destroy,
    suggest: ({ word }) => context?.client.suggest(word) || []
  };
}
