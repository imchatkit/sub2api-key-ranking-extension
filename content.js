(() => {
  "use strict";

  const ROOT_ID = "sub2api-key-ranking-root";
  const API_BASE = "/api/v1";
  const MAX_CONCURRENCY = 5;
  const KEY_PAGE_SIZE = 1000;
  const RANK_METRICS = {
    actualCost: { label: "实际费用", field: "total_actual_cost" },
    tokens: { label: "Token", field: "total_tokens" },
    requests: { label: "请求数", field: "total_requests" }
  };

  const state = {
    open: false,
    loading: false,
    completed: 0,
    total: 0,
    rows: [],
    errors: [],
    metric: "actualCost",
    range: null,
    abortController: null
  };

  let root;
  let panel;
  let tableBody;
  let statusNode;
  let summaryNode;
  let rangeNode;
  let metricSelect;
  let refreshButton;
  let copyButton;

  function init() {
    if (document.getElementById(ROOT_ID)) return;
    if (!isSub2ApiAdminUsagePage()) return;
    state.range = detectDateRange();
    installFetchObserver();
    buildUi();
    render();
  }

  function isSub2ApiAdminUsagePage() {
    if (location.pathname !== "/admin/usage") return false;
    if (document.title.includes("Sub2API")) return true;
    return Boolean(
      document.querySelector('a[href="/admin/usage"]') &&
      document.querySelector('a[href="/keys"]')
    );
  }

  function buildUi() {
    root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <button class="s2akr-trigger" type="button" title="API Key 排行">API Key 排行</button>
      <section class="s2akr-panel" aria-label="API Key 排行面板">
        <div class="s2akr-header">
          <div>
            <div class="s2akr-title">API Key 排行</div>
            <div class="s2akr-range"></div>
          </div>
          <button class="s2akr-close" type="button" title="关闭">×</button>
        </div>
        <div class="s2akr-toolbar">
          <label class="s2akr-control">
            <span>排序</span>
            <select class="s2akr-metric">
              <option value="actualCost">实际费用</option>
              <option value="tokens">Token</option>
              <option value="requests">请求数</option>
            </select>
          </label>
          <button class="s2akr-refresh" type="button">刷新</button>
          <button class="s2akr-copy" type="button">复制 CSV</button>
        </div>
        <div class="s2akr-summary"></div>
        <div class="s2akr-status"></div>
        <div class="s2akr-table-wrap">
          <table class="s2akr-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Key 名称</th>
                <th>ID</th>
                <th>分组</th>
                <th>状态</th>
                <th>请求数</th>
                <th>Token</th>
                <th>实际费用</th>
                <th>标准费用</th>
                <th>平均耗时</th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
      </section>
    `;
    document.documentElement.appendChild(root);

    const trigger = root.querySelector(".s2akr-trigger");
    panel = root.querySelector(".s2akr-panel");
    tableBody = root.querySelector("tbody");
    statusNode = root.querySelector(".s2akr-status");
    summaryNode = root.querySelector(".s2akr-summary");
    rangeNode = root.querySelector(".s2akr-range");
    metricSelect = root.querySelector(".s2akr-metric");
    refreshButton = root.querySelector(".s2akr-refresh");
    copyButton = root.querySelector(".s2akr-copy");

    trigger.addEventListener("click", () => {
      state.open = !state.open;
      if (state.open && state.rows.length === 0 && !state.loading) {
        refreshRanking();
      }
      render();
    });
    root.querySelector(".s2akr-close").addEventListener("click", () => {
      state.open = false;
      render();
    });
    refreshButton.addEventListener("click", refreshRanking);
    copyButton.addEventListener("click", copyCsv);
    metricSelect.addEventListener("change", () => {
      state.metric = metricSelect.value;
      sortRows();
      render();
    });
  }

  function installFetchObserver() {
    const originalFetch = window.fetch;
    if (originalFetch.__s2akrPatched) return;

    const patchedFetch = async (...args) => {
      const response = await originalFetch(...args);
      try {
        const requestUrl = typeof args[0] === "string" ? args[0] : args[0]?.url;
        updateRangeFromUrl(requestUrl);
      } catch {
        // Best effort only. Ranking can still run without the range cache.
      }
      return response;
    };
    patchedFetch.__s2akrPatched = true;
    window.fetch = patchedFetch;
  }

  function detectDateRange() {
    const entries = performance.getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((name) => name.includes(`${API_BASE}/admin/usage`))
      .reverse();

    for (const name of entries) {
      const range = parseRangeFromUrl(name);
      if (range) return range;
    }

    return {
      start_date: "",
      end_date: "",
      timezone: getTimezone()
    };
  }

  function updateRangeFromUrl(url) {
    const range = parseRangeFromUrl(url);
    if (!range) return;
    state.range = range;
    renderRange();
  }

  function parseRangeFromUrl(rawUrl) {
    if (!rawUrl || !String(rawUrl).includes(`${API_BASE}/admin/usage`)) return null;
    const url = new URL(rawUrl, location.origin);
    const start = url.searchParams.get("start_date");
    const end = url.searchParams.get("end_date");
    const timezone = url.searchParams.get("timezone") || getTimezone();
    if (!start && !end) return null;
    return {
      start_date: start || "",
      end_date: end || "",
      timezone
    };
  }

  async function refreshRanking() {
    if (state.loading) return;
    state.abortController?.abort();
    state.abortController = new AbortController();
    state.loading = true;
    state.completed = 0;
    state.total = 0;
    state.rows = [];
    state.errors = [];
    state.range = detectDateRange() || state.range;
    render();

    try {
      const keys = await fetchAllKeys(state.abortController.signal);
      state.total = keys.length;
      render();
      const rows = await mapLimit(keys, MAX_CONCURRENCY, async (apiKey) => {
        try {
          const stats = await fetchStats(apiKey.id, state.abortController.signal);
          return normalizeRow(apiKey, stats, null);
        } catch (error) {
          state.errors.push(`${apiKey.name || apiKey.id}: ${getErrorMessage(error)}`);
          return normalizeRow(apiKey, null, error);
        } finally {
          state.completed += 1;
          renderProgress();
        }
      });
      state.rows = rows;
      sortRows();
    } catch (error) {
      if (error.name !== "AbortError") {
        state.errors.push(getErrorMessage(error));
      }
    } finally {
      state.loading = false;
      render();
    }
  }

  async function fetchAllKeys(signal) {
    const first = await apiGet("/keys", { page: 1, page_size: KEY_PAGE_SIZE }, signal);
    const items = [...(first.items || [])];
    const pages = Number(first.pages || 1);

    for (let page = 2; page <= pages; page += 1) {
      const data = await apiGet("/keys", { page, page_size: KEY_PAGE_SIZE }, signal);
      items.push(...(data.items || []));
    }

    return items;
  }

  async function fetchStats(apiKeyId, signal) {
    const params = {
      api_key_id: apiKeyId
    };
    if (state.range?.start_date) params.start_date = state.range.start_date;
    if (state.range?.end_date) params.end_date = state.range.end_date;
    if (state.range?.timezone) params.timezone = state.range.timezone;
    return apiGet("/admin/usage/stats", params, signal);
  }

  async function apiGet(path, params, signal) {
    const url = new URL(`${API_BASE}${path}`, location.origin);
    const query = { ...params };
    if (!query.timezone) query.timezone = getTimezone();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    const token = localStorage.getItem("auth_token") || "";
    const headers = {
      "Accept-Language": document.documentElement.lang || navigator.language || "zh"
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(url.toString(), {
      credentials: "include",
      headers,
      signal
    });
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(json?.message || `HTTP ${response.status}`);
    }
    if (json && typeof json === "object" && "code" in json && json.code !== 0) {
      throw new Error(json.message || "接口返回错误");
    }
    return json?.data ?? json;
  }

  async function mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let index = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = index;
        index += 1;
        results[current] = await worker(items[current], current);
      }
    });
    await Promise.all(workers);
    return results;
  }

  function normalizeRow(apiKey, stats, error) {
    return {
      id: apiKey.id,
      name: apiKey.name || `#${apiKey.id}`,
      group: apiKey.group?.name || "",
      status: apiKey.status || "",
      total_requests: numberOrZero(stats?.total_requests),
      total_tokens: numberOrZero(stats?.total_tokens),
      total_cost: numberOrZero(stats?.total_cost),
      total_actual_cost: numberOrZero(stats?.total_actual_cost),
      average_duration_ms: numberOrZero(stats?.average_duration_ms),
      error: error ? getErrorMessage(error) : ""
    };
  }

  function sortRows() {
    const field = RANK_METRICS[state.metric]?.field || RANK_METRICS.actualCost.field;
    state.rows.sort((a, b) => {
      if (a.error && !b.error) return 1;
      if (!a.error && b.error) return -1;
      return numberOrZero(b[field]) - numberOrZero(a[field]);
    });
  }

  function render() {
    if (!root) return;
    panel.classList.toggle("s2akr-open", state.open);
    metricSelect.value = state.metric;
    refreshButton.disabled = state.loading;
    copyButton.disabled = state.rows.length === 0;
    renderRange();
    renderProgress();
    renderSummary();
    renderRows();
  }

  function renderRange() {
    const range = state.range;
    const text = range?.start_date || range?.end_date
      ? `${range.start_date || "不限"} 至 ${range.end_date || "不限"} · ${range.timezone || getTimezone()}`
      : `未检测到页面日期范围 · ${range?.timezone || getTimezone()}`;
    rangeNode.textContent = text;
  }

  function renderProgress() {
    if (state.loading) {
      statusNode.textContent = `加载中：已完成 ${state.completed} / ${state.total || "..."}`;
      return;
    }
    if (state.errors.length) {
      statusNode.textContent = `完成，${state.errors.length} 个 Key 拉取失败。`;
      return;
    }
    statusNode.textContent = state.rows.length ? "完成" : "点击刷新生成排行";
  }

  function renderSummary() {
    const totals = state.rows.reduce((acc, row) => {
      if (row.error) return acc;
      acc.requests += row.total_requests;
      acc.tokens += row.total_tokens;
      acc.actualCost += row.total_actual_cost;
      return acc;
    }, { requests: 0, tokens: 0, actualCost: 0 });
    summaryNode.textContent = `Key ${state.rows.length} 个 · 请求 ${formatInteger(totals.requests)} · Token ${formatCompact(totals.tokens)} · 实际费用 ${formatUsd(totals.actualCost)}`;
  }

  function renderRows() {
    const fragment = document.createDocumentFragment();
    state.rows.forEach((row, index) => {
      const tr = document.createElement("tr");
      if (row.error) tr.className = "s2akr-error-row";
      tr.innerHTML = `
        <td>${index + 1}</td>
        <td title="${escapeHtml(row.error || row.name)}">${escapeHtml(row.name)}</td>
        <td>${escapeHtml(String(row.id))}</td>
        <td>${escapeHtml(row.group || "-")}</td>
        <td>${escapeHtml(row.status || "-")}</td>
        <td>${formatInteger(row.total_requests)}</td>
        <td>${formatCompact(row.total_tokens)}</td>
        <td>${formatUsd(row.total_actual_cost)}</td>
        <td>${formatUsd(row.total_cost)}</td>
        <td>${formatDuration(row.average_duration_ms)}</td>
      `;
      fragment.appendChild(tr);
    });
    tableBody.replaceChildren(fragment);
  }

  async function copyCsv() {
    const headers = ["排名", "Key 名称", "ID", "分组", "状态", "请求数", "Token", "实际费用", "标准费用", "平均耗时(ms)", "错误"];
    const lines = [headers.join(",")];
    state.rows.forEach((row, index) => {
      lines.push([
        index + 1,
        row.name,
        row.id,
        row.group,
        row.status,
        row.total_requests,
        row.total_tokens,
        row.total_actual_cost,
        row.total_cost,
        Math.round(row.average_duration_ms),
        row.error
      ].map(csvCell).join(","));
    });
    await navigator.clipboard.writeText(lines.join("\n"));
    statusNode.textContent = "CSV 已复制";
  }

  function csvCell(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function getTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
    } catch {
      return "Asia/Shanghai";
    }
  }

  function numberOrZero(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function getErrorMessage(error) {
    return error?.message || String(error || "未知错误");
  }

  function formatInteger(value) {
    return Math.round(numberOrZero(value)).toLocaleString();
  }

  function formatCompact(value) {
    const number = numberOrZero(value);
    if (number >= 1e9) return `${(number / 1e9).toFixed(2)}B`;
    if (number >= 1e6) return `${(number / 1e6).toFixed(2)}M`;
    if (number >= 1e3) return `${(number / 1e3).toFixed(2)}K`;
    return formatInteger(number);
  }

  function formatUsd(value) {
    return `$${numberOrZero(value).toFixed(4)}`;
  }

  function formatDuration(value) {
    const number = numberOrZero(value);
    if (!number) return "-";
    if (number >= 1000) return `${(number / 1000).toFixed(2)}s`;
    return `${Math.round(number)}ms`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
