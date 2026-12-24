(() => {
  const app = globalThis.SubsPleaseQbit;
  if (!app) return;

  const BUTTON_CLASS = "sp-qbt-rule-button";
  const WIDGET_ID = "sp-qbt-missing-rules-widget";
  const SCHEDULE_LINK_SELECTOR = "#full-schedule-table td.all-schedule-show a";
  const RULE_CACHE_MS = 15_000;
  const state = {
    initialized: false,
    knownRuleNames: new Set(),
    ruleCache: new Map(),
    ruleRequests: new Map(),
    deletedRules: new Map(),
    ruleDefinitions: new Map(),
  };

  function getScheduleEntries() {
    return [...document.querySelectorAll(SCHEDULE_LINK_SELECTOR)]
      .map((link) => ({
        link,
        container: link.closest("td.all-schedule-show") || link.parentElement,
        title: app.normalizeTitle(link.textContent),
      }))
      .filter(
        (entry) =>
          entry.container &&
          entry.title.length >= 2 &&
          entry.title.length <= 100,
      );
  }

  function setButtonState(button, title) {
    const exists = state.knownRuleNames.has(app.normalizeRuleName(title));
    button.dataset.exists = String(exists);
    button.innerHTML = "<span>✕</span>";
    button.classList.toggle("is-added", exists);
    button.classList.toggle("is-missing", !exists);
    button.setAttribute(
      "aria-label",
      exists ? `Delete RSS rule for ${title}` : `Add RSS rule for ${title}`,
    );
    button.title = exists
      ? "Remove this SubsPlease RSS download rule"
      : "Create an RSS download rule";
  }

  function disableRuleButtons(label, title) {
    const hideLabel = label === "qBittorrent unavailable";
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => {
      button.disabled = true;
      button.textContent = hideLabel ? "" : label;
      button.title = title;
    });
  }

  function injectButtons() {
    for (const { container, link, title } of getScheduleEntries()) {
      if (container.querySelector(`.${BUTTON_CLASS}`)) continue;

      const button = document.createElement("button");
      button.type = "button";
      button.className = BUTTON_CLASS;
      button.dataset.animeTitle = title;
      button.addEventListener("click", onRuleButtonClick);
      setButtonState(button, title);
      container.insertBefore(button, link);
    }
  }

  function normalizeFeedUrl(feed) {
    return String(feed || "")
      .trim()
      .replace(/\/+$/, "")
      .toLowerCase();
  }

  function getMissingRuleGroups(rules, feeds, scheduleTitles = new Set()) {
    const groups = new Map();

    for (const [ruleName, rawRule] of Object.entries(rules || {})) {
      const title = String(ruleName || "").trim();

      if (!title || scheduleTitles.has(app.normalizeRuleName(title))) {
        continue;
      }

      let rule = rawRule;

      if (typeof rule === "string") {
        try {
          rule = JSON.parse(rule);
        } catch {
          rule = {};
        }
      }

      state.ruleDefinitions.set(app.normalizeRuleName(title), {
        title: ruleName,
        rule,
      });

      const isDeleted = state.deletedRules.has(app.normalizeRuleName(title));
      const affectedFeeds = isDeleted
        ? ["Uncategorized"]
        : Array.isArray(rule?.affectedFeeds)
          ? rule.affectedFeeds
          : [rule?.affectedFeeds].filter(Boolean);

      const matchingFeeds = [
        ...new Set(
          affectedFeeds
            .map((feed) => String(feed || "").trim())
            .filter(Boolean),
        ),
      ];

      if (!result?.ok) throw new Error(result?.error || "Operation failed.");

      const normalizedTitle = app.normalizeRuleName(title);
      if (exists) state.knownRuleNames.delete(normalizedTitle);
      else state.knownRuleNames.add(normalizedTitle);
      state.ruleCache.clear();
      setButtonState(button, title);
    } catch (error) {
      button.title = error?.message || "Operation failed.";
      window.alert(`SubsPlease RSS Manager: ${button.title}`);
    } finally {
      button.disabled = false;
    }
  }

  async function onMissingRuleClick(event) {
    const button = event.target.closest(".sp-qbt-missing-rule-button");
    if (!button) return;

    const title = button.dataset.animeTitle;
    const normalizedTitle = app.normalizeRuleName(title);
    const exists = button.dataset.exists === "true";

    button.disabled = true;

    try {
      const settings = await app.getSettings();

      if (exists) {
        const original = state.ruleDefinitions.get(normalizedTitle);

        const result = await app.sendRuntimeMessage({
          type: "REMOVE_RULE",
          title,
          settings,
        });

        if (!result?.ok) {
          throw new Error(result?.error || "Could not delete the RSS rule.");
        }

        state.deletedRules.set(normalizedTitle, {
          title: original?.title || title,
          rule: original?.rule || null,
        });

        state.knownRuleNames.delete(normalizedTitle);
      } else {
        const deleted = state.deletedRules.get(normalizedTitle);

        if (!deleted) {
          throw new Error("Could not find the deleted RSS rule.");
        }

        const result = await app.sendRuntimeMessage({
          type: "ADD_RULE",
          title: deleted.title,
          settings,
        });

        if (!result?.ok) {
          throw new Error(result?.error || "Could not restore the RSS rule.");
        }

        state.deletedRules.delete(normalizedTitle);
        state.knownRuleNames.add(normalizedTitle);
      }

      state.ruleCache.clear();

      await refreshRulesAndMissingList();
    } catch (error) {
      button.title = error?.message || "Operation failed.";

      window.alert(`SubsPlease RSS Manager: ${button.title}`);
    } finally {
      button.disabled = false;
    }
  }

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    injectButtons();
    void refreshRulesAndMissingList().catch((error) =>
      console.warn("Could not refresh qBittorrent RSS rules.", error),
    );
  }

  function start() {
    void testConnectionOnPageLoad();
    if (getScheduleEntries().length) {
      initialize();
      return;
    }

    const observer = new MutationObserver(() => {
      if (!getScheduleEntries().length) return;
      clearTimeout(timeout);
      observer.disconnect();
      initialize();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    const timeout = setTimeout(() => {
      observer.disconnect();
      initialize();
    }, 7_500);
  }

  async function testConnectionOnPageLoad() {
    try {
      const settings = await app.getSettings();

      if (!settings?.url || !settings?.username || !settings?.password) {
        throw new Error("Configure qBittorrent connection settings.");
      }

      const connectionSettings = {
        ...settings,
        url: settings.url,
      };

      // This page is already initializing its RSS widget. Do not trigger a
      // second REFRESH_RULES request while the initial cleanup is running.
      const connection = await app.sendRuntimeMessage({
        type: "TEST_CONNECTION",
        settings: connectionSettings,
        refreshTabs: false,
      });

      if (!connection?.ok) {
        throw new Error(connection?.error || "Connection failed.");
      }

      const feedResult = await app.sendRuntimeMessage({
        type: "GET_FEEDS",
        settings: connectionSettings,
      });

      if (!feedResult?.ok) {
        throw new Error(feedResult?.error || "Could not retrieve RSS feeds.");
      }

      await chrome.storage.local.set({
        connectionState: {
          ok: true,
          version: connection.version || "",
          feeds: feedResult.feeds || feedResult.names || [],
          checkedAt: Date.now(),
          error: "",
        },
      });
    } catch (error) {
      await chrome.storage.local.set({
        connectionState: {
          ok: false,
          feeds: [],
          checkedAt: Date.now(),
          error: error?.message || "Connection failed.",
        },
      });

      console.warn("qBittorrent connection test failed.", error);
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "REFRESH_RULES") return;
    injectButtons();
    void refreshRulesAndMissingList().catch((error) =>
      console.warn("Could not refresh qBittorrent RSS rules.", error),
    );
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
