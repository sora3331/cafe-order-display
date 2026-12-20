(function () {
  "use strict";

  var API_BASE = window.CAFE_API_BASE || "../api";
  var API_FILE_SUFFIX = window.CAFE_API_FILE_SUFFIX === ".php" ? ".php" : "";
  var POLLING_INTERVAL_MS = 1000;
  var REQUEST_TIMEOUT_MS = 5000;
  var DEVICE_ID_KEY = "cafe-demo-device-id";
  var categories = [
    {
      id: "curry",
      name: "カレー",
      className: "category-curry",
      color: "#f2c200",
      contrast: "#111111",
      soft: "#fff7cc",
      visible: true
    },
    {
      id: "pasta",
      name: "パスタ",
      className: "category-pasta",
      color: "#15803d",
      contrast: "#ffffff",
      soft: "#dcfce7",
      visible: true
    },
    {
      id: "bowl",
      name: "アラカルト",
      className: "category-donburi",
      color: "#2563eb",
      contrast: "#ffffff",
      soft: "#dbeafe",
      visible: true
    },
    {
      id: "hot_sandwich",
      name: "ホットサンド",
      className: "category-hot-sand",
      color: "#be185d",
      contrast: "#ffffff",
      soft: "#fce1ee",
      visible: true
    }
  ];

  var listeners = [];
  var refreshPromise = null;
  var hasLoadedRemoteState = false;
  var currentState = createEmptyState();

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function createEmptyState() {
    var orders = {};
    categories.forEach(function (category) {
      orders[category.id] = {
        unused: [],
        preparing: [],
        ready: [],
        picked_up: []
      };
    });
    return {
      version: 2,
      revision: 0,
      sequence: 0,
      updatedAt: null,
      pollingIntervalMs: POLLING_INTERVAL_MS,
      lastEventId: 0,
      categories: clone(categories),
      orders: orders
    };
  }

  function normalizeState(state) {
    var next = state && state.orders ? clone(state) : createEmptyState();
    next.categories = Array.isArray(next.categories) ? next.categories : clone(categories);
    next.categories.forEach(function (category) {
      if (typeof category.visible !== "boolean") {
        category.visible = true;
      }
    });
    next.pollingIntervalMs = Number(next.pollingIntervalMs || POLLING_INTERVAL_MS);
    next.lastEventId = Number(next.lastEventId || 0);
    categories.forEach(function (category) {
      if (!next.orders[category.id]) {
        next.orders[category.id] = {
          unused: [],
          preparing: [],
          ready: [],
          picked_up: []
        };
      }
      ["unused", "preparing", "ready", "picked_up"].forEach(function (status) {
        if (!Array.isArray(next.orders[category.id][status])) {
          next.orders[category.id][status] = [];
        }
      });
    });
    return next;
  }

  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "cafe-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  function getDeviceId() {
    try {
      var stored = window.sessionStorage.getItem(DEVICE_ID_KEY);
      if (stored) {
        return stored;
      }
      var created = "browser-" + createId();
      window.sessionStorage.setItem(DEVICE_ID_KEY, created);
      return created;
    } catch (error) {
      return "browser-" + createId();
    }
  }

  function ApiError(message, status, code) {
    Error.call(this, message);
    this.name = "ApiError";
    this.message = message;
    this.status = status || 0;
    this.code = code || "NETWORK_ERROR";
  }

  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function requestJson(path, options) {
    var settings = options || {};
    var headers = Object.assign({ Accept: "application/json" }, settings.headers || {});
    var controller = typeof window.AbortController === "function" ? new window.AbortController() : null;
    var timeoutId = null;
    if (settings.body != null) {
      headers["Content-Type"] = "application/json";
    }

    if (controller) {
      timeoutId = window.setTimeout(function () {
        controller.abort();
      }, REQUEST_TIMEOUT_MS);
    }

    return window
      .fetch(API_BASE + path.split("?")[0] + API_FILE_SUFFIX + (path.indexOf("?") < 0 ? "" : path.slice(path.indexOf("?"))), {
        method: settings.method || "GET",
        headers: headers,
        body: settings.body == null ? undefined : JSON.stringify(settings.body),
        cache: "no-store",
        credentials: "same-origin",
        signal: controller ? controller.signal : undefined
      })
      .then(function (response) {
        return response
          .json()
          .catch(function () {
            throw new ApiError("サーバーから不正な応答が返されました。", response.status, "INVALID_RESPONSE");
          })
          .then(function (body) {
            if (!response.ok) {
              throw new ApiError(
                body.message || "サーバーとの通信に失敗しました。",
                response.status,
                body.error
              );
            }
            return body;
          });
      })
      .catch(function (error) {
        if (error instanceof ApiError) {
          throw error;
        }
        if (error && error.name === "AbortError") {
          throw new ApiError("サーバーから応答がありません。", 0, "REQUEST_TIMEOUT");
        }
        throw new ApiError("サーバーに接続できません。", 0, "NETWORK_ERROR");
      })
      .finally(function () {
        if (timeoutId) {
          window.clearTimeout(timeoutId);
        }
      });
  }

  function notify() {
    var snapshot = clone(currentState);
    listeners.slice().forEach(function (listener) {
      listener(snapshot);
    });
  }

  function loadState() {
    return clone(currentState);
  }

  function refreshState() {
    if (refreshPromise) {
      return refreshPromise;
    }
    refreshPromise = requestJson("/state")
      .then(function (state) {
        var nextState = normalizeState(state);
        var hasChanged = !hasLoadedRemoteState ||
          Number(nextState.revision || 0) !== Number(currentState.revision || 0) ||
          Number(nextState.lastEventId || 0) !== Number(currentState.lastEventId || 0) ||
          String(nextState.updatedAt || "") !== String(currentState.updatedAt || "");
        currentState = nextState;
        hasLoadedRemoteState = true;
        if (hasChanged) {
          notify();
        }
        return loadState();
      })
      .finally(function () {
        refreshPromise = null;
      });
    return refreshPromise;
  }

  function refreshStateAfterWrite() {
    var pendingRefresh = refreshPromise;
    if (!pendingRefresh) {
      return refreshState();
    }
    return pendingRefresh
      .catch(function () {
        return null;
      })
      .then(function () {
        return refreshState();
      });
  }

  function postAndRefresh(path, body) {
    return requestJson(path, {
      method: "POST",
      body: Object.assign(
        {
          requestId: createId(),
          deviceId: getDeviceId()
        },
        body || {}
      )
    }).then(function (result) {
      return refreshStateAfterWrite().then(function (state) {
        return { result: result, state: state };
      }).catch(function (error) {
        error.serverSaved = true;
        throw error;
      });
    });
  }

  function moveNextToPreparing(categoryId, expectedUnusedNumber) {
    return postAndRefresh("/transition", {
      action: "next_to_preparing",
      categoryId: categoryId,
      expectedUnusedNumber: Number(expectedUnusedNumber)
    });
  }

  function transitionExisting(action, categoryId, number, orderId, revision) {
    return postAndRefresh("/transition", {
      action: action,
      categoryId: categoryId,
      number: Number(number),
      orderId: orderId || undefined,
      revision: revision == null ? undefined : Number(revision)
    });
  }

  function markReady(categoryId, number, orderId, revision) {
    return transitionExisting("mark_ready", categoryId, number, orderId, revision);
  }

  function backToPreparing(categoryId, number, orderId, revision) {
    return transitionExisting("back_to_preparing", categoryId, number, orderId, revision);
  }

  function backToUnused(categoryId, number, orderId, revision) {
    return transitionExisting("back_to_unused", categoryId, number, orderId, revision);
  }

  function markPickedUp(categoryId, number, orderId, revision) {
    return transitionExisting("mark_picked_up", categoryId, number, orderId, revision);
  }

  function restoreReady(categoryId, number, orderId, revision) {
    return transitionExisting("restore_ready", categoryId, number, orderId, revision);
  }

  function resetState() {
    return postAndRefresh("/reset", {});
  }

  function setTicketLimits(limits, expectedLimits) {
    return postAndRefresh("/ticket-limits", { limits: limits, expectedLimits: expectedLimits });
  }

  function setCategoryVisibility(visibility, expectedVisibility) {
    return postAndRefresh("/category-visibility", { visibility: visibility, expectedVisibility: expectedVisibility });
  }

  function getEvents(afterEventId, limit) {
    return requestJson(
      "/events?afterEventId=" + encodeURIComponent(Number(afterEventId || 0)) +
        "&limit=" + encodeURIComponent(Number(limit || 100))
    );
  }

  function getHealth() {
    return requestJson("/health");
  }

  function getCategory(categoryId) {
    return currentState.categories.filter(function (category) {
      return category.id === categoryId;
    })[0] || null;
  }

  function flattenByStatus(state, status) {
    var items = [];
    state.categories.forEach(function (category) {
      if (category.visible === false) {
        return;
      }
      var categoryOrders = state.orders[category.id];
      (categoryOrders && categoryOrders[status] ? categoryOrders[status] : []).forEach(function (item) {
        items.push(Object.assign({}, item, {
          categoryId: category.id,
          categoryName: category.name,
          categoryClassName: category.className,
          categoryColor: category.color,
          categoryContrast: category.contrast,
          categorySoft: category.soft
        }));
      });
    });
    return items;
  }

  function getPreparingOrders(state) {
    return flattenByStatus(state, "preparing").sort(function (a, b) {
      return Number(a.preparedOrder || 0) - Number(b.preparedOrder || 0);
    });
  }

  function getReadyOrders(state) {
    return flattenByStatus(state, "ready").sort(function (a, b) {
      return Number(b.readyOrder || 0) - Number(a.readyOrder || 0);
    });
  }

  function subscribe(callback) {
    listeners.push(callback);
    return function () {
      listeners = listeners.filter(function (listener) {
        return listener !== callback;
      });
    };
  }

  window.CafeOrderState = {
    ApiError: ApiError,
    apiBase: API_BASE,
    categories: clone(categories),
    pollingIntervalMs: POLLING_INTERVAL_MS,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    createInitialState: createEmptyState,
    loadState: loadState,
    refreshState: refreshState,
    moveNextToPreparing: moveNextToPreparing,
    markReady: markReady,
    backToPreparing: backToPreparing,
    backToUnused: backToUnused,
    markPickedUp: markPickedUp,
    restoreReady: restoreReady,
    resetState: resetState,
    setTicketLimits: setTicketLimits,
    setCategoryVisibility: setCategoryVisibility,
    getEvents: getEvents,
    getHealth: getHealth,
    getCategory: getCategory,
    getPreparingOrders: getPreparingOrders,
    getReadyOrders: getReadyOrders,
    subscribe: subscribe
  };
})();
