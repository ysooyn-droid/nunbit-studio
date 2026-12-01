"use strict";

const WorkspaceStorage = (() => {
  // Public OAuth configuration from the institution's standard Google Cloud project.
  const clientId = "";
  const deploymentId = "";
  const scopes = [
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/userinfo.email",
  ].join(" ");
  const enabled = /^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) && /^[\w-]+$/.test(deploymentId);
  const keys = ["profiles", "stamps", "works", "logs"];
  const empty = () => Object.fromEntries(keys.map(key => [key, []]));
  const identity = (item) => item.key + ":" + (item.id || item.remove || item.value.id);
  const maxBatch = 12 * 1024 * 1024;

  class Store {
    constructor(local) {
      this.local = local;
      this.data = local.data;
      this.ready = local.ready;
      this.revisions = new Map();
      this.pending = Promise.resolve();
      this.token = null;
    }

    queue(operation) {
      const next = this.pending.then(operation);
      this.pending = next.catch(() => {});
      return next;
    }

    async call(operation, args = {}) {
      if (!this.token || Date.now() >= this.expires) {
        throw new Error("Google 연결 시간이 끝났어요. 계정을 다시 연결한 뒤 시도해 주세요.");
      }
      const response = await fetch("https://script.googleapis.com/v1/scripts/" + deploymentId + ":run", {
        method: "POST",
        credentials: "omit",
        headers: {Authorization: "Bearer " + this.token, "Content-Type": "application/json"},
        body: JSON.stringify({function: "workspaceRequest", parameters: [operation, args]}),
        signal: AbortSignal.timeout(120_000),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && !result.error && Object.hasOwn(result.response || {}, "result")) return result.response.result;
      const reason = result.error?.details?.[0]?.errorMessage || "";
      if (reason.includes("RECORD_CONFLICT")) throw new Error("다른 기기에서 변경한 항목이에요. 새로고침 후 다시 시도해 주세요.");
      if (reason.includes("ACCESS_DENIED") || response.status === 403) throw new Error("기관에서 승인한 계정과 공유 드라이브 권한을 확인해 주세요.");
      if (response.status === 401) throw new Error("Google 계정을 다시 연결해 주세요.");
      throw new Error("공유 저장소에 연결할 수 없어요. Apps Script 배포와 Workspace 설정을 확인해 주세요.");
    }

    async readShared(reuse) {
      const metadata = await this.call("list");
      const data = empty();
      const revisions = new Map();
      const cache = new Map(keys.flatMap(key => this.data[key].map(value => [identity({key, value}), value])));
      const items = metadata.filter(item => !item.deleted);
      for (const item of metadata) revisions.set(identity(item), item);
      // Fetch bounded groups to avoid combining all images in one Apps Script response.
      for (let offset = 0; offset < items.length; offset += 3) {
        await Promise.all(items.slice(offset, offset + 3).map(async item => {
          const id = identity(item);
          const cached = reuse && this.revisions.get(id)?.revision === item.revision && cache.get(id);
          data[item.key].push(cached || await this.call("read", item));
        }));
      }
      this.data = LocalData.validate({format: "nunbit-studio", version: 1, data});
      this.revisions = revisions;
    }

    connect(token) {
      return this.queue(async () => {
        const previous = {token: this.token, expires: this.expires};
        this.token = token.access_token;
        this.expires = Date.now() + Number(token.expires_in) * 1000;
        try { await this.readShared(false); }
        catch (error) {
          this.token = previous.token;
          this.expires = previous.expires;
          throw error;
        }
      });
    }

    disconnect() {
      this.token = null;
      this.revisions.clear();
      this.data = this.local.data;
    }

    refresh() {
      return this.queue(() => this.readShared(true));
    }

    async writeShared(changes) {
      const prepared = changes.map(change => {
        const id = change.remove || change.value.id;
        return {key: change.key, id, revision: this.revisions.get(identity(change))?.revision || 0,
          ...(change.remove ? {remove: true} : {value: change.value})};
      });
      if (prepared.length > 25 || JSON.stringify(prepared).length > maxBatch) {
        throw new Error("저장할 묶음이 너무 커요. 파일 크기를 줄인 뒤 다시 저장해 주세요.");
      }
      const args = {request: LocalData.id(), changes: prepared};
      let rows;
      try { rows = await this.call("write", args); }
      catch (error) {
        if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
        rows = await this.call("write", args);
      }
      for (const row of rows) this.revisions.set(identity(row), row);
      for (const change of changes) {
        const list = this.data[change.key];
        const id = change.remove || change.value.id;
        const index = list.findIndex(item => item.id === id);
        if (change.remove) { if (index >= 0) list.splice(index, 1); }
        else if (index >= 0) list[index] = change.value;
        else list.push(change.value);
      }
    }

    write(changes) {
      if (!changes.length) return Promise.resolve();
      return this.queue(() => this.token ? this.writeShared(changes) : this.local.write(changes));
    }

    put(key, value) { return this.write([{key, value}]); }
    remove(key, remove) { return this.write([{key, remove}]); }

    backup() {
      return this.queue(() => this.token ? {format: "nunbit-studio", version: 1, data: structuredClone(this.data)} : this.local.backup());
    }

    async importNew(data) {
      const aliases = new Set(this.data.profiles.map(profile => profile.alias));
      for (const key of keys) for (const value of data[key]) {
        if (this.revisions.has(identity({key, value})) || (key === "profiles" && aliases.has(value.alias))) continue;
        await this.writeShared([{key, value}]);
        if (key === "profiles") aliases.add(value.alias);
      }
    }

    importLocal() {
      return this.queue(async () => {
        if (!this.token) throw new Error("기관 Google 계정을 먼저 연결해 주세요.");
        await this.readShared(true);
        await this.importNew((await this.local.backup()).data);
      });
    }

    restore(raw) {
      return this.queue(async () => {
        if (!this.token) return this.local.restore(raw);
        const data = LocalData.validate(raw);
        await this.readShared(true);
        const existing = this.revisions.size;
        await this.importNew(data);
        return this.revisions.size - existing;
      });
    }
  }

  function mount(store, changed) {
    if (!enabled) return;
    const host = document.getElementById("workspace-sync");
    const status = host.querySelector("[role=status]");
    const signIn = host.querySelector("[data-workspace-login]");
    const actions = host.querySelector("[data-workspace-actions]");
    host.hidden = false;
    let busy = false;
    let client;
    async function run(operation) {
      if (busy) return;
      busy = true;
      const buttons = [...host.querySelectorAll("button")];
      const page = document.getElementById("main");
      page.inert = true;
      buttons.forEach(button => { button.disabled = true; });
      status.textContent = "Workspace 저장소를 확인하고 있어요…";
      try {
        await operation();
        status.textContent = store.token ? "기관 공유 저장소에 연결됐어요." : "현재 기기 저장소를 사용 중이에요.";
      } catch (error) {
        status.textContent = error.message || "기관 공유 저장소에 연결할 수 없어요.";
      } finally {
        changed();
        signIn.textContent = store.token ? "Google 계정 다시 연결" : "기관 Google 계정 연결";
        actions.hidden = !store.token;
        busy = false;
        page.inert = false;
        buttons.forEach(button => { button.disabled = !client && button === signIn; });
      }
    }

    const gis = document.createElement("script");
    gis.src = "https://accounts.google.com/gsi/client";
    gis.async = true;
    gis.onload = () => {
      client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: scopes,
        include_granted_scopes: false,
        callback: token => {
          if (token.error || !token.access_token) {
            status.textContent = "Google 계정 연결을 완료하지 못했어요.";
            return;
          }
          run(() => store.connect(token));
        },
        error_callback: () => {
          status.textContent = "Google 팝업을 열 수 없어요. 브라우저의 팝업 설정을 확인해 주세요.";
        },
      });
      signIn.disabled = false;
      store.requestAuthorization = () => client.requestAccessToken({prompt: "select_account"});
    };
    gis.onerror = () => { status.textContent = "Google 로그인 모듈을 불러오지 못했어요."; };
    document.head.append(gis);
    signIn.onclick = () => store.requestAuthorization?.();
    host.querySelector("[data-workspace-refresh]").onclick = () => run(() => store.refresh());
    host.querySelector("[data-workspace-import]").onclick = () => {
      if (confirm("이 브라우저에 남아 있는 작품·도장·설정·기록을 기관 공유 드라이브로 복사할까요?")) {
        run(() => store.importLocal());
      }
    };
    host.querySelector("[data-workspace-logout]").onclick = () => run(() => store.queue(() => store.disconnect()));
  }

  return {Store, mount};
})();
