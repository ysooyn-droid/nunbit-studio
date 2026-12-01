"use strict";

const RecordSync = (() => {
  // The project's URL and publishable key are public browser configuration.
  const projectUrl = "";
  const publishableKey = "";
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(projectUrl) && Boolean(publishableKey);
  const sessionKey = "nunbit-record-session:" + projectUrl;
  const table = "/rest/v1/nunbit_activity_records";
  const remote = new Map();
  const pageSize = 100;
  let session;
  let pending = Promise.resolve();
  let loaded = false;
  let store;
  let panel;
  let onChange;

  function persistSession(value) {
    session = value;
    try {
      if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
      else sessionStorage.removeItem(sessionKey);
    } catch {
      // The active tab can still use its in-memory session.
    }
  }

  function readSession() {
    try {
      const value = JSON.parse(sessionStorage.getItem(sessionKey));
      if (typeof value?.access_token === "string" && typeof value.refresh_token === "string") return value;
    } catch {
      // Treat missing or unreadable session storage as signed out.
    }
  }

  async function request(path, { method = "GET", body, token, prefer } = {}) {
    const headers = { apikey: publishableKey };
    if (token) headers.Authorization = "Bearer " + token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    const response = await fetch(projectUrl + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const error = new Error("공유 저장소에 연결하지 못했어요.");
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  function storeSession(data) {
    if (typeof data?.access_token !== "string" || typeof data.refresh_token !== "string") {
      throw new Error("로그인 응답을 확인할 수 없어요.");
    }
    persistSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expiresAt: Date.now() + Number(data.expires_in) * 1000,
    });
  }

  async function authorized(path, options) {
    if (!session) throw new Error("직원 계정으로 로그인해 주세요.");
    if (!(session.expiresAt > Date.now() + 30_000)) {
      try {
        storeSession(await request("/auth/v1/token?grant_type=refresh_token", {
          method: "POST", body: { refresh_token: session.refresh_token },
        }));
      } catch (error) {
        if ([400, 401, 403].includes(error.status)) resetSession();
        throw error;
      }
    }
    try {
      return await request(path, { ...options, token: session.access_token });
    } catch (error) {
      if (error.status === 401) resetSession();
      throw error;
    }
  }

  function enqueue(operation) {
    const next = pending.then(operation);
    pending = next.catch(() => {});
    return next;
  }

  function query(path, params) {
    return path + "?" + new URLSearchParams(params);
  }

  function validateRow(row) {
    if (!row || !/^[a-zA-Z0-9-]{1,129}$/.test(row.id) || !Number.isSafeInteger(row.revision) ||
        (row.payload !== null && (!LocalData.validLog(row.payload) || row.payload.id !== row.id))) {
      throw new Error("공유된 활동 기록의 형식을 확인할 수 없어요.");
    }
    return row;
  }

  async function downloadRecords() {
    // The staff RLS policy exposes only the signed-in user's active membership.
    const memberships = await authorized("/rest/v1/nunbit_staff?select=user_id&limit=1");
    if (!memberships.length) {
      resetSession();
      throw new Error("이 계정은 공유 기록에 접근할 수 없어요. 기관 관리자에게 문의해 주세요.");
    }
    const result = new Map();
    let cursor;
    do {
      const params = { select: "id,revision,payload", order: "id.asc", limit: pageSize };
      if (cursor) params.id = "gt." + cursor;
      const rows = await authorized(query(table, params));
      for (const row of rows) result.set(row.id, validateRow(row));
      cursor = rows.length === pageSize ? rows.at(-1).id : null;
    } while (cursor);
    remote.clear();
    for (const [id, row] of result) remote.set(id, row);
    loaded = true;
  }

  async function insertRecords(records) {
    // Importing the same backup twice, or importing a deleted ID, is harmless.
    for (const record of records) {
      if (!LocalData.validLog(record)) throw new Error("이 기기에 형식이 올바르지 않은 기록이 있어요.");
    }
    for (let offset = 0; offset < records.length; offset += 20) {
      const body = records.slice(offset, offset + 20).map((record) => ({ id: record.id, payload: record }));
      const rows = await authorized(table, {
        method: "POST", body, prefer: "resolution=ignore-duplicates,return=representation",
      });
      for (const row of rows) remote.set(row.id, validateRow(row));
    }
  }

  function list(local) {
    return [...local.filter((record) => !remote.has(record.id)),
      ...Array.from(remote.values(), (row) => row.payload).filter(Boolean)];
  }

  async function shareNew(record) {
    if (!session) return true;
    try {
      await enqueue(() => insertRecords([record]));
      return true;
    } catch {
      status("기기에 저장했어요. 연결이 복구되면 ‘이 기기 기록 공유’로 다시 시도해 주세요.");
      return false;
    }
  }

  async function updateRecord(record, notes, deleting = false) {
    return enqueue(async () => {
      if (session && !loaded) await downloadRecords();
      const original = remote.get(record.id);
      if (!original) {
        return deleting ? store.remove("logs", record.id) : store.put("logs", { ...record, notes });
      }
      if (original.payload === null) {
        throw new Error("다른 기기에서 삭제된 기록이에요. 기록을 새로고침해 주세요.");
      }
      const payload = deleting ? null : { ...record, notes };
      const rows = await authorized(query(table, {
        id: "eq." + record.id, revision: "eq." + original.revision,
      }), { method: "PATCH", body: { payload }, prefer: "return=representation" });
      if (rows.length !== 1) {
        throw new Error("다른 기기에서 이 기록을 변경했어요. 기록을 새로고침한 뒤 다시 시도해 주세요.");
      }
      remote.set(record.id, validateRow(rows[0]));
      if (deleting && store.data.logs.some((local) => local.id === record.id)) {
        await store.remove("logs", record.id);
      }
    });
  }

  function status(message) {
    if (panel) panel.querySelector("[role=status]").textContent = message;
  }

  function updatePanel() {
    if (!panel) return;
    panel.querySelector("form").hidden = Boolean(session);
    panel.querySelector("[data-sync-actions]").hidden = !session;
  }

  function resetSession() {
    persistSession(undefined);
    remote.clear();
    loaded = false;
    updatePanel();
    onChange?.();
  }

  async function panelAction(operation) {
    const active = [...panel.querySelectorAll("button,input")];
    if (active.some((element) => element.disabled)) return;
    active.forEach((element) => { element.disabled = true; });
    status("공유 기록을 확인하는 중이에요…");
    try {
      await enqueue(operation);
      status(session ? "공유 기록을 불러왔어요." : "이 기기에 저장된 기록을 보고 있어요.");
    } catch (error) {
      status(error.message || "공유 기록을 불러올 수 없어요.");
    } finally {
      updatePanel();
      active.forEach((element) => { element.disabled = false; });
    }
  }

  function refresh() {
    if (session && panel) panelAction(async () => {
      await downloadRecords();
      onChange();
    });
  }

  function init(localStore, changed) {
    store = localStore;
    onChange = changed;
    if (!configured) return;
    panel = document.getElementById("record-sync");
    session = readSession();
    panel.innerHTML = `
      <p class="small" role="status">직원 계정으로 로그인하면 여러 기기의 기록을 함께 볼 수 있어요.</p>
      <form class="actions">
        <label>업무 이메일 <input name="email" type="email" autocomplete="username" required></label>
        <label>비밀번호 <input name="password" type="password" autocomplete="current-password" required></label>
        <button class="button primary" type="submit">공유 기록 로그인</button>
      </form>
      <div class="actions" data-sync-actions hidden>
        <button class="button" type="button" data-sync-refresh>기록 새로고침</button>
        <button class="button" type="button" data-sync-import>이 기기 기록 공유</button>
        <button class="button" type="button" data-sync-logout>로그아웃</button>
      </div>`;
    panel.hidden = false;
    updatePanel();

    const form = panel.querySelector("form");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const fields = new FormData(form);
      form.elements.password.value = "";
      panelAction(async () => {
        try {
          const data = await request("/auth/v1/token?grant_type=password", {
            method: "POST", body: { email: fields.get("email"), password: fields.get("password") },
          });
          storeSession(data);
        } catch {
          throw new Error("로그인할 수 없어요. 업무 이메일과 비밀번호를 확인해 주세요.");
        }
        await downloadRecords();
        onChange();
      });
    });
    panel.querySelector("[data-sync-refresh]").onclick = refresh;
    panel.querySelector("[data-sync-import]").onclick = () => {
      if (!window.confirm("이 브라우저의 활동 기록을 직원 계정과 공유할까요? 이용인 별칭과 치료사 관찰도 함께 공유돼요.")) return;
      panelAction(async () => {
        await downloadRecords();
        await insertRecords(store.data.logs.filter((record) => !remote.has(record.id)));
        onChange();
      });
    };
    panel.querySelector("[data-sync-logout]").onclick = () => panelAction(async () => {
      const token = session?.access_token;
      resetSession();
      if (token) {
        await request("/auth/v1/logout?scope=local", { method: "POST", token }).catch(() => {});
      }
    });
  }

  return { init, list, refresh, shareNew, updateRecord };
})();
