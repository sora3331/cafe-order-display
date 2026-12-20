(function () {
  "use strict";

  var stateApi = window.CafeOrderState;
  var MAX_TICKET_COUNT = 45;
  var gestures = window.CafeStaffGestures || null;
  var board = document.getElementById("categoryBoard");
  var selectedOrderText = document.getElementById("selectedOrderText");
  var staffConnectionPanel = document.getElementById("staffConnectionPanel");
  var syncStatus = document.getElementById("syncStatus");
  var syncMessage = document.getElementById("syncMessage");
  var syncUpdatedAt = document.getElementById("syncUpdatedAt");
  var staffNotification = document.getElementById("staffNotification");
  var staffNotificationIcon = document.getElementById("staffNotificationIcon");
  var staffNotificationText = document.getElementById("staffNotificationText");
  var moveActions = document.querySelector(".move-actions");
  var settingsButton = document.getElementById("settingsButton");
  var settingsMenu = document.getElementById("settingsMenu");
  var ticketLimitButton = document.getElementById("ticketLimitButton");
  var ticketLimitModal = document.getElementById("ticketLimitModal");
  var ticketLimitForm = document.getElementById("ticketLimitForm");
  var ticketLimitFields = document.getElementById("ticketLimitFields");
  var ticketLimitError = document.getElementById("ticketLimitError");
  var ticketLimitCancelButton = document.getElementById("ticketLimitCancelButton");
  var ticketLimitSaveButton = document.getElementById("ticketLimitSaveButton");
  var categoryVisibilityButton = document.getElementById("categoryVisibilityButton");
  var categoryVisibilityModal = document.getElementById("categoryVisibilityModal");
  var categoryVisibilityForm = document.getElementById("categoryVisibilityForm");
  var categoryVisibilityFields = document.getElementById("categoryVisibilityFields");
  var categoryVisibilityError = document.getElementById("categoryVisibilityError");
  var categoryVisibilityCancelButton = document.getElementById("categoryVisibilityCancelButton");
  var categoryVisibilitySaveButton = document.getElementById("categoryVisibilitySaveButton");
  var pickedUpViewButton = document.getElementById("pickedUpViewButton");
  var pickedUpView = document.getElementById("pickedUpView");
  var pickedUpBoard = document.getElementById("pickedUpBoard");
  var resetButton = document.getElementById("resetButton");

  var selectedOrder = null;
  var selectedOrders = [];
  var multiSelectEnabled = Boolean(window.CafeUiTrial && window.CafeUiTrial.enabled);
  var multiSelectMode = multiSelectEnabled;
  var clearSelectionButton = null;
  var selectionDialog = null;
  var selectionDialogSummary, selectionDialogList;
  var selectionDialogKey = null;
  var failureDialog = null;
  var failureReport = null;
  var failureSummary, failureStatus, failureResults, failureGuide, failureRefreshButton;
  var currentView = "orders";
  var isApplyingTransition = false;
  var isRefreshing = false;
  var ticketLimitBaseline = null;
  var categoryVisibilityBaseline = null;
  var notificationTimer = null;
  var lastSuccessfulFetchAt = null;
  var connectionStartedAt = Date.now();
  var connectionState = "checking";
  var orderScrollPositions = {};
  var readyScrollObserver = multiSelectEnabled && typeof window.ResizeObserver === "function"
    ? new window.ResizeObserver(updateReadyScrollHints) : null;
  var CONNECTION_STALE_MS = Number(stateApi.requestTimeoutMs || 5000) + 1000;
  var transitionActions = {
    toReady: {
      id: "markReadyButton",
      className: "move-action-button move-ready-button",
      label: "完成へ進む",
      action: "to-ready"
    },
    toUnused: {
      id: "backToUnusedButton",
      className: "move-action-button move-unused-button",
      label: "未使用に戻る",
      action: "to-unused"
    },
    toPickedUp: {
      id: "markPickedUpButton",
      className: "move-action-button move-picked-up-button",
      label: "受け取り済みにする",
      action: "to-picked-up"
    },
    toPreparing: {
      id: "backToPreparingButton",
      className: "move-action-button move-back-button",
      label: "準備中に戻る",
      action: "to-preparing"
    },
    restoreReady: {
      id: "restoreReadyButton",
      className: "move-action-button move-ready-button restore-ready-button",
      label: "完成に戻る",
      action: "restore-ready"
    }
  };

  function createElement(tagName, className, text) {
    var element = document.createElement(tagName);
    if (className) {
      element.className = className;
    }
    if (text != null) {
      element.textContent = text;
    }
    return element;
  }

  function stateTitle(status) {
    if (status === "unused") {
      return "未使用";
    }
    if (status === "preparing") {
      return "準備中";
    }
    if (status === "ready") {
      return "完成";
    }
    if (status === "picked_up") {
      return "受け取り済み";
    }
    return "";
  }

  function getCategory(state, categoryId) {
    return state.categories.filter(function (category) {
      return category.id === categoryId;
    })[0] || null;
  }

  function getCategoryOrders(state, categoryId) {
    return state.orders[categoryId] || null;
  }

  function orderExists(state, categoryId, status, number) {
    return Boolean(findOrder(state, categoryId, status, number));
  }

  function findOrder(state, categoryId, status, number) {
    var orders = getCategoryOrders(state, categoryId);
    if (!orders || !Array.isArray(orders[status])) {
      return null;
    }
    return orders[status].filter(function (item) {
      return String(item.number) === String(number);
    })[0] || null;
  }

  function isSelected(categoryId, status, number) {
    return selectedOrders.some(function (order) {
      return order.categoryId === categoryId && order.status === status &&
        String(order.number) === String(number);
    });
  }

  function closestWithin(target, selector, root) {
    var element = target;
    while (element && element !== root) {
      if (element.matches && element.matches(selector)) {
        return element;
      }
      element = element.parentElement;
    }
    return null;
  }

  function normalizeSelectedOrder(state) {
    selectedOrders = selectedOrders.filter(function (order) {
      var currentOrder = findOrder(state, order.categoryId, order.status, order.number);
      var category = getCategory(state, order.categoryId);
      if (!currentOrder || !category || category.visible === false ||
          currentOrder.orderId !== order.orderId) return false;
      order.categoryName = category.name;
      order.revision = currentOrder.revision;
      return true;
    });
    selectedOrder = selectedOrders[0] || null;
    return Boolean(selectedOrder);
  }

  function selectOrder(categoryId, status, number) {
    if (isApplyingTransition) return;
    normalizeSelectedOrder(stateApi.loadState());
    if (multiSelectMode && selectedOrder && selectedOrder.status !== status) {
      showNotification("error", "同じ状態の番号だけ選べます。別の状態を選ぶには「解除」を押してください。", 5000);
      return;
    }
    if (isSelected(categoryId, status, number)) {
      selectedOrders = selectedOrders.filter(function (order) {
        return !(order.categoryId === categoryId && order.status === status && String(order.number) === String(number));
      });
      selectedOrder = selectedOrders[0] || null;
      render();
      return;
    }

    var state = stateApi.loadState();
    var category = getCategory(state, categoryId);

    var currentOrder = findOrder(state, categoryId, status, number);
    if (!category || !currentOrder) {
      clearSelectionOnly();
      render();
      return;
    }

    var nextOrder = {
      categoryId: category.id,
      categoryName: category.name,
      status: status,
      number: Number(number),
      orderId: currentOrder.orderId,
      revision: currentOrder.revision
    };
    selectedOrders = multiSelectMode ? selectedOrders.concat(nextOrder) : [nextOrder];
    selectedOrder = selectedOrders[0];
    render();
  }

  function clearSelectionOnly() {
    selectedOrder = null;
    selectedOrders = [];
  }

  function initializeMultiSelection() {
    if (!multiSelectEnabled) return;
    var label = document.querySelector(".selection-label");
    var controls = createElement("div", "selection-controls");
    label.replaceWith(controls);
    controls.appendChild(label);
    clearSelectionButton = createElement("button", "selection-clear-button", "選択を解除");
    clearSelectionButton.id = "clearSelectionButton";
    clearSelectionButton.type = "button";
    clearSelectionButton.setAttribute("aria-label", "選択をすべて解除");
    var headerActions = document.querySelector(".header-actions");
    headerActions.insertBefore(pickedUpViewButton, headerActions.firstChild);
    headerActions.insertBefore(clearSelectionButton, pickedUpViewButton.nextSibling);
    clearSelectionButton.addEventListener("click", function () {
      if (isApplyingTransition) return;
      clearSelectionOnly();
      hideNotification();
      render();
    });
  }

  function initializeSelectionDetails() {
    if (!multiSelectEnabled) return;
    var button = createElement("button", "selected-order-text selection-details-button");
    button.id = selectedOrderText.id;
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", "selectionDetailsDialog");
    selectedOrderText.replaceWith(button);
    selectedOrderText = button;
    document.querySelector(".selection-label").textContent = "選択中（タップで確認）";
    selectionDialog = createElement("dialog", "trial-selection-dialog");
    selectionDialog.id = "selectionDetailsDialog";
    selectionDialog.setAttribute("aria-labelledby", "selectionDetailsTitle");
    selectionDialog.setAttribute("aria-describedby", "selectionDetailsSummary");
    var title = createElement("h2", "", "選択中の番号");
    title.id = "selectionDetailsTitle";
    title.tabIndex = -1;
    selectionDialogSummary = createElement("p", "selection-details-summary");
    selectionDialogSummary.id = "selectionDetailsSummary";
    selectionDialogSummary.setAttribute("aria-live", "polite");
    selectionDialogSummary.setAttribute("aria-atomic", "true");
    selectionDialogList = createElement("div", "selection-details-list");
    var guide = createElement("p", "selection-details-guide", "閉じても選択はそのままです。状態を変える操作は、元の画面の下のボタンから行えます。");
    var actions = createElement("div", "selection-details-actions");
    var close = createElement("button", "modal-save-button", "閉じる");
    close.id = "selectionDetailsCloseButton";
    close.type = "button";
    actions.appendChild(close);
    selectionDialog.append(title, selectionDialogSummary, selectionDialogList, guide, actions);
    document.body.appendChild(selectionDialog);
    button.addEventListener("click", function () {
      if (isApplyingTransition) return;
      render();
      if (!selectedOrders.length) return;
      updateSelectionDetails(stateApi.loadState());
      selectionDialog.showModal();
      title.focus();
    });
    close.addEventListener("click", function () { selectionDialog.close(); });
  }

  function updateSelectionDetails(state) {
    if (!selectionDialog) return;
    selectedOrderText.disabled = isApplyingTransition || selectedOrders.length === 0;
    selectedOrderText.setAttribute("aria-label", selectedOrders.length
      ? stateTitle(selectedOrder.status) + "の選択中" + selectedOrders.length + "件の番号を確認"
      : "選択されていません");
    var key = JSON.stringify(selectedOrders.map(function (order) {
      return [order.categoryId, order.categoryName, order.status, order.number, order.orderId];
    }));
    if (key === selectionDialogKey) return;
    selectionDialogKey = key;
    selectionDialogSummary.textContent = selectedOrders.length
      ? stateTitle(selectedOrder.status) + "・" + selectedOrders.length + "件選択中"
      : "選択中の番号はありません。状態が変わった番号は選択から外れます。";
    var scrollTop = selectionDialogList.scrollTop;
    selectionDialogList.replaceChildren();
    state.categories.forEach(function (category) {
      var numbers = selectedOrders.filter(function (order) { return order.categoryId === category.id; })
        .map(function (order) { return order.number; }).sort(function (a, b) { return a - b; });
      if (!numbers.length) return;
      var section = createElement("section", "selection-details-group");
      section.dataset.category = category.id;
      section.appendChild(createElement("h3", "", category.name + "（" + numbers.length + "件）"));
      var list = createElement("ul", "selection-details-numbers");
      numbers.forEach(function (number) { list.appendChild(createElement("li", "", String(number))); });
      section.appendChild(list);
      selectionDialogList.appendChild(section);
    });
    selectionDialogList.scrollTop = scrollTop;
  }

  function formatConnectionTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function setConnectionStatus(nextState, errorMessage) {
    connectionState = nextState;
    staffConnectionPanel.classList.toggle("is-checking", nextState === "checking");
    staffConnectionPanel.classList.toggle("is-connected", nextState === "connected");
    staffConnectionPanel.classList.toggle("is-disconnected", nextState === "disconnected");

    if (nextState === "checking") {
      syncStatus.textContent = "接続確認中";
      syncMessage.textContent = "サーバーへの接続を確認しています";
    } else if (nextState === "connected") {
      syncStatus.textContent = "接続中";
      syncMessage.textContent = "サーバーと同期しています";
    } else {
      syncStatus.textContent = "サーバー未接続";
      syncMessage.textContent = "表示内容が古い可能性があります";
    }

    syncUpdatedAt.textContent = lastSuccessfulFetchAt
      ? "最終更新 " + formatConnectionTime(lastSuccessfulFetchAt)
      : "最終更新 取得できていません";
    staffConnectionPanel.title = nextState === "disconnected"
      ? (errorMessage || "サーバーから応答がありません")
      : "";
  }

  function markConnectionSuccessful() {
    lastSuccessfulFetchAt = Date.now();
    setConnectionStatus("connected");
  }

  function checkConnectionFreshness() {
    var lastResponseAt = lastSuccessfulFetchAt || connectionStartedAt;
    if (Date.now() - lastResponseAt >= CONNECTION_STALE_MS && connectionState !== "disconnected") {
      setConnectionStatus("disconnected", "サーバーから一定時間応答がありません");
    }
  }

  function hideNotification() {
    if (notificationTimer) {
      window.clearTimeout(notificationTimer);
      notificationTimer = null;
    }
    staffNotification.hidden = true;
  }

  function showNotification(type, message, durationMs) {
    hideNotification();
    staffNotification.className = "staff-notification is-" + type;
    staffNotification.hidden = false;
    staffNotificationIcon.textContent = type === "error" ? "!" : (type === "success" ? "OK" : "...");
    staffNotificationText.textContent = message;
    staffNotification.setAttribute("role", type === "error" ? "alert" : "status");
    staffNotification.setAttribute("aria-live", type === "error" ? "assertive" : "polite");

    if (durationMs) {
      notificationTimer = window.setTimeout(hideNotification, durationMs);
    }
  }

  function isTimeoutError(error) {
    return error && error.code === "REQUEST_TIMEOUT";
  }

  function isNetworkError(error) {
    return error && (error.code === "NETWORK_ERROR" || Number(error.status || 0) === 0) && !isTimeoutError(error);
  }

  function transitionErrorMessage(error, isReset) {
    if (error && error.serverSaved) {
      return isReset
        ? "一括クリアはサーバーで完了しましたが、最新表示を取得できませんでした。\n最新状態を再取得します。"
        : "状態はサーバーに保存されましたが、最新表示を取得できませんでした。\n最新状態を再取得します。";
    }
    if (isTimeoutError(error)) {
      return isReset
        ? "一括クリアの結果を確認できませんでした。\nサーバーから応答がないため、最新状態を再取得します。"
        : "サーバーから応答がありません。\n状態が保存されたか確認できないため、最新状態を再取得します。";
    }
    if (isNetworkError(error)) {
      return isReset
        ? "一括クリアに失敗しました。\n現在の注文状態は初期化されていません。\nサーバーへの接続を確認してください。"
        : "サーバーに接続できませんでした。\n状態は変更されていません。\n接続状況を確認して、もう一度操作してください。";
    }
    if (error && error.code === "INVALID_TRANSITION") {
      return "この操作は現在の状態では実行できません。\n最新の状態を確認してください。";
    }
    if (error && Number(error.status) === 409) {
      return "ほかの端末で状態が更新されました。\n最新の状態を読み込みます。内容を確認して、もう一度操作してください。";
    }
    if (error && Number(error.status) >= 500) {
      return isReset
        ? "一括クリアに失敗しました。\n現在の注文状態は初期化されていません。\nしばらくしてからもう一度お試しください。"
        : "サーバーでエラーが発生しました。\n状態は変更されていません。しばらくしてからもう一度お試しください。";
    }
    return isReset
      ? "一括クリアに失敗しました。\n現在の注文状態は初期化されていません。"
      : ((error && error.message) || "状態変更に失敗しました。") + "\n最新の状態を確認してください。";
  }

  function initializeFailureDialog() {
    if (!multiSelectEnabled) return;
    failureDialog = createElement("dialog", "trial-failure-dialog");
    failureDialog.id = "transitionFailureDialog";
    failureDialog.setAttribute("aria-labelledby", "transitionFailureTitle");
    failureDialog.setAttribute("aria-describedby", "transitionFailureSummary");
    var title = createElement("h2", "", "操作が途中で止まりました");
    title.id = "transitionFailureTitle";
    title.tabIndex = -1;
    failureSummary = createElement("p", "");
    failureSummary.id = "transitionFailureSummary";
    failureStatus = createElement("p", "failure-status");
    failureStatus.setAttribute("role", "status");
    failureResults = createElement("div", "failure-results");
    failureGuide = createElement("p", "failure-guide");
    var actions = createElement("div", "failure-actions");
    failureRefreshButton = createElement("button", "modal-cancel-button", "状態を再確認");
    failureRefreshButton.id = "failureRefreshButton";
    failureRefreshButton.type = "button";
    var close = createElement("button", "modal-save-button", "確認して閉じる");
    close.id = "failureCloseButton";
    close.type = "button";
    actions.append(failureRefreshButton, close);
    failureDialog.append(title, failureSummary, failureStatus, failureResults, failureGuide, actions);
    document.body.appendChild(failureDialog);
    failureRefreshButton.addEventListener("click", function () {
      if (failureReport && !failureReport.checking) checkFailureReport(failureReport);
    });
    close.addEventListener("click", function () { failureDialog.close(); });
    failureDialog.addEventListener("close", function () {
      failureReport = null;
      hideNotification();
    });
  }

  function failureCause(error) {
    if (error && Number(error.status) === 409) return "ほかの端末で番号の状態が変わったため、操作を停止しました。";
    if (error && error.serverSaved) return "保存後の最新状態を取得できなかったため、操作を停止しました。";
    if (isTimeoutError(error) || isNetworkError(error)) return "通信の応答を確認できなかったため、操作を停止しました。";
    if (error && Number(error.status) >= 500) return "サーバーでエラーが発生したため、操作を停止しました。";
    return (error && error.message) || "操作を完了できませんでした。";
  }

  function currentFailureState(state, source) {
    var orders = getCategoryOrders(state, source.categoryId);
    if (!orders) return null;
    if (orders.unused.some(function (number) { return String(number) === String(source.number); })) return { status: "unused", sameOrder: true };
    var found = null;
    ["preparing", "ready", "picked_up"].some(function (status) {
      var order = findOrder(state, source.categoryId, status, source.number);
      if (!order) return false;
      found = { status: status, sameOrder: !source.orderId || order.orderId === source.orderId };
      return true;
    });
    return found;
  }

  function renderFailureReport(report) {
    if (failureReport !== report) return;
    failureSummary.textContent = report.cause + (report.sources.length
      ? "\nこの操作で保存を確認できた注文：" + report.confirmed + "/" + report.sources.length + "件。" : "");
    failureStatus.textContent = report.checking ? "最新の状態を確認しています…"
      : report.fresh ? "最新状態を確認しました（" + formatConnectionTime(report.checkedAt) + "）"
      : "最新状態を取得できませんでした。通信を確認して「状態を再確認」を押してください。";
    failureRefreshButton.disabled = report.checking;
    var groups = { updated: [], pending: [], changed: [], unknown: [] };
    report.sources.forEach(function (source) {
      var label = source.categoryName + " " + source.number;
      var current = report.fresh ? currentFailureState(report.state, source) : null;
      if (!current) groups.unknown.push(label);
      else if (!current.sameOrder) groups.changed.push(label + "（別の注文に切り替わっています）");
      else if (current.status === report.destination) groups.updated.push(label);
      else if (current.status === source.status) groups.pending.push(label);
      else groups.changed.push(label + "（現在：" + stateTitle(current.status) + "）");
    });
    var labels = {
      updated: stateTitle(report.destination) + "を確認", pending: "元の状態に残っている番号",
      changed: "別の状態・別の注文になった番号", unknown: "現在の状態を確認できない番号"
    };
    failureResults.replaceChildren();
    Object.keys(groups).forEach(function (kind) {
      if (!groups[kind].length) return;
      var section = createElement("section", "failure-result-group");
      section.dataset.resultKind = kind;
      section.appendChild(createElement("h3", "", labels[kind] + "：" + groups[kind].length + "件"));
      section.appendChild(createElement("p", "", groups[kind].join("、")));
      failureResults.appendChild(section);
    });
    failureGuide.textContent = report.fresh
      ? report.sources.length
        ? "表示を確認して閉じてください。元の状態に残っている番号だけ、下の操作ボタンから操作し直せます。自動でのやり直しは行いません。"
        : "最新表示を確認して閉じてください。自動でのやり直しは行いません。"
      : "最新状態を確認できるまでは、操作し直さずにお待ちください。自動でのやり直しは行いません。";
  }

  function checkFailureReport(report) {
    report.checking = true;
    renderFailureReport(report);
    return stateApi.refreshState().then(function (state) {
      markConnectionSuccessful();
      report.state = state;
      report.fresh = true;
      report.checkedAt = Date.now();
    }).catch(function (error) {
      report.fresh = false;
      setConnectionStatus("disconnected", error.message || "サーバーに接続できません");
    }).finally(function () {
      report.checking = false;
      renderFailureReport(report);
    });
  }

  function resynchronizeAfterFailure() {
    return stateApi.refreshState()
      .then(function () {
        markConnectionSuccessful();
        return true;
      })
      .catch(function (error) {
        setConnectionStatus("disconnected", error.message || "サーバーに接続できません");
        return false;
      });
  }

  function handleTransitionFailure(error, options) {
    var settings = options || {};
    if (isTimeoutError(error) || isNetworkError(error)) {
      setConnectionStatus("disconnected", error.message || "サーバーに接続できません");
    }
    if (failureDialog) {
      var sources = settings.failureOrders || [];
      var confirmed = typeof settings.confirmedCount === "function" ? settings.confirmedCount() : 0;
      if (error && error.serverSaved && confirmed < sources.length) confirmed += 1;
      failureReport = { sources: sources, destination: settings.failureDestination, confirmed: confirmed,
        cause: failureCause(error), fresh: false, checking: true };
      showNotification("error", failureReport.cause + (sources.length ? "\n更新を確認できた注文：" + confirmed + "/" + sources.length + "件。" : ""));
      renderFailureReport(failureReport);
      if (!failureDialog.open) {
        failureDialog.showModal();
        failureDialog.querySelector("h2").focus();
      }
      return checkFailureReport(failureReport);
    }
    var message = transitionErrorMessage(error, Boolean(settings.isReset));
    if (typeof settings.failurePrefix === "function") message = settings.failurePrefix() + "\n" + message;
    showNotification("error", message, settings.isReset ? 12000 : 9000);
    return resynchronizeAfterFailure();
  }

  function runTransition(action, options) {
    var settings = options || {};
    if (isApplyingTransition) {
      return Promise.resolve(false);
    }

    isApplyingTransition = true;
    board.setAttribute("aria-busy", "true");
    pickedUpBoard.setAttribute("aria-busy", "true");
    resetButton.disabled = true;
    showNotification("processing", "更新中…");
    render();

    return Promise.resolve()
      .then(action)
      .then(function () {
        markConnectionSuccessful();
        showNotification("success", settings.successMessage || "状態を更新しました", 3000);
        return true;
      })
      .catch(function (error) {
        if (typeof settings.onError === "function") {
          settings.onError(error);
        }
        if (error && error.code === "STALE_SETTINGS") {
          showNotification("error", error.message, 9000);
          return resynchronizeAfterFailure().then(function () { return false; });
        }
        return handleTransitionFailure(error, settings).then(function () {
          return false;
        });
      })
      .finally(function () {
        isApplyingTransition = false;
        resetButton.disabled = false;
        board.removeAttribute("aria-busy");
        pickedUpBoard.removeAttribute("aria-busy");
        render();
      });
  }

  function moveNextUnusedToPreparing(categoryId) {
    var state = stateApi.loadState();
    var category = getCategory(state, categoryId);
    var orders = getCategoryOrders(state, categoryId);
    var nextNumber = orders && orders.unused.length ? orders.unused[0] : null;
    if (!categoryId) {
      return;
    }

    return runTransition(function () {
      return stateApi.moveNextToPreparing(categoryId, nextNumber).then(function () {
        clearSelectionOnly();
      });
    }, {
      successMessage: category && nextNumber != null
        ? category.name + " " + nextNumber + "を準備中にしました"
        : "準備中へ移動しました"
    });
  }

  function getSelectedForTransition(expectedStatus) {
    var state = stateApi.loadState();
    if (!selectedOrder || selectedOrder.status !== expectedStatus) {
      normalizeSelectedOrder(state);
      showNotification("error", "選択した注文の状態が変わりました。\n最新の状態を確認してください。", 7000);
      render();
      return null;
    }

    if (!orderExists(state, selectedOrder.categoryId, selectedOrder.status, selectedOrder.number)) {
      clearSelectionOnly();
      showNotification("error", "選択した注文が見つかりません。\n最新の状態を確認してください。", 7000);
      render();
      return null;
    }

    return {
      categoryId: selectedOrder.categoryId,
      status: selectedOrder.status,
      number: selectedOrder.number,
      orderId: selectedOrder.orderId,
      revision: selectedOrder.revision
    };
  }

  function moveOrders(sources, destination) {
    var methods = {
      "preparing:ready": "markReady", "preparing:unused": "backToUnused",
      "ready:preparing": "backToPreparing", "ready:picked_up": "markPickedUp",
      "picked_up:ready": "restoreReady"
    };
    if (isApplyingTransition || !sources.length) return Promise.resolve(false);
    sources = sources.map(function (order) { return Object.assign({}, order); });
    var status = sources[0].status;
    var method = methods[status + ":" + destination];
    if (!method || sources.some(function (order) { return order.status !== status; })) return Promise.resolve(false);
    var completed = 0;
    return runTransition(function () {
      // Preserve each captured order revision. Stop at the first failed request;
      // never silently retry orders whose save result is unknown.
      return sources.reduce(function (chain, source) {
        return chain.then(function () {
          showNotification("processing", sources.length + "件を更新中…（" + completed + "件完了）");
          return stateApi[method](source.categoryId, source.number, source.orderId, source.revision).then(function () {
            completed += 1;
            selectedOrders = selectedOrders.filter(function (order) { return order.orderId !== source.orderId; });
            selectedOrder = selectedOrders[0] || null;
          });
        });
      }, Promise.resolve()).then(clearSelectionOnly);
    }, {
      failureOrders: sources,
      failureDestination: destination,
      confirmedCount: function () { return completed; },
      successMessage: sources.length > 1
        ? sources.length + "件を" + stateTitle(destination) + "に移動しました"
        : sources[0].categoryName + " " + sources[0].number + "を" + stateTitle(destination) + "に移動しました",
      failurePrefix: sources.length > 1 ? function () {
        return "まとめて操作を途中で停止しました（更新を確認できた注文：" + completed + "/" + sources.length + "件）。";
      } : null
    });
  }

  function moveSelectedToReady() {
    if (multiSelectEnabled) return moveOrders(selectedOrders.slice(), "ready");
    var target = getSelectedForTransition("preparing");
    if (!target) {
      return;
    }

    return runTransition(function () {
      return stateApi
        .markReady(target.categoryId, target.number, target.orderId, target.revision)
        .then(function () { clearSelectionOnly(); });
    }, {
      successMessage: selectedOrder.categoryName + " " + target.number + "を完成にしました"
    });
  }

  function moveSelectedToPreparing() {
    if (multiSelectEnabled) return moveOrders(selectedOrders.slice(), "preparing");
    var target = getSelectedForTransition("ready");
    if (!target) {
      return;
    }

    return runTransition(function () {
      return stateApi
        .backToPreparing(target.categoryId, target.number, target.orderId, target.revision)
        .then(function () { clearSelectionOnly(); });
    }, {
      successMessage: selectedOrder.categoryName + " " + target.number + "を準備中に戻しました"
    });
  }

  function moveSelectedToUnused() {
    if (multiSelectEnabled) return moveOrders(selectedOrders.slice(), "unused");
    var target = getSelectedForTransition("preparing");
    if (!target) {
      return;
    }

    return runTransition(function () {
      return stateApi
        .backToUnused(target.categoryId, target.number, target.orderId, target.revision)
        .then(function () { clearSelectionOnly(); });
    }, {
      successMessage: selectedOrder.categoryName + " " + target.number + "を未使用に戻しました"
    });
  }

  function moveSelectedToPickedUp() {
    if (multiSelectEnabled) return moveOrders(selectedOrders.slice(), "picked_up");
    var target = getSelectedForTransition("ready");
    if (!target) {
      return;
    }

    return runTransition(function () {
      return stateApi
        .markPickedUp(target.categoryId, target.number, target.orderId, target.revision)
        .then(function () { clearSelectionOnly(); });
    }, {
      successMessage: selectedOrder.categoryName + " " + target.number + "を受け取り済みにしました"
    });
  }

  function moveSelectedPickedUpToReady() {
    if (multiSelectEnabled) return moveOrders(selectedOrders.slice(), "ready");
    var target = getSelectedForTransition("picked_up");
    if (!target) {
      return;
    }

    return runTransition(function () {
      return stateApi
        .restoreReady(target.categoryId, target.number, target.orderId, target.revision)
        .then(function () { clearSelectionOnly(); });
    }, {
      successMessage: selectedOrder.categoryName + " " + target.number + "を完成に戻しました"
    });
  }

  function renderOrderButton(category, status, item) {
    var button = createElement("button", "order-card", item.number);
    var selected = Boolean(isSelected(category.id, status, item.number));
    button.type = "button";
    button.dataset.action = "select-order";
    button.dataset.categoryId = category.id;
    button.dataset.status = status;
    button.dataset.number = item.number;
    if (gestures) {
      button.dataset.orderId = item.orderId;
      button.dataset.revision = item.revision;
    }
    button.disabled = isApplyingTransition;
    button.setAttribute("aria-pressed", String(selected));
    if (multiSelectMode && selectedOrder && selectedOrder.status !== status) {
      button.classList.add("selection-incompatible");
      button.setAttribute("aria-disabled", "true");
    }

    if (selected) {
      button.classList.add("selected-order");
    }
    if (status === "picked_up") {
      button.classList.add("picked-up-order-card");
      button.setAttribute(
        "aria-label",
        category.name + " " + item.number + "、受け取り済み"
      );
    }

    return button;
  }

  function renderUnusedSection(category, orders) {
    var nextNumber = orders.unused[0];
    var section = createElement("section", "state-section unused-state move-target");
    section.dataset.state = "unused";

    if (nextNumber == null) {
      section.classList.add("empty-unused-state");
    }

    var action = createElement("button", "unused-action");
    action.type = "button";
    action.disabled = nextNumber == null || isApplyingTransition;
    action.dataset.action = "next-to-preparing";
    action.dataset.categoryId = category.id;
    action.setAttribute("aria-label", category.name + "の発券欄。次番号 " + (nextNumber == null ? "なし" : nextNumber) + "、残り枚数 " + orders.unused.length + "枚");

    if (nextNumber == null) {
      action.classList.add("empty-unused-action");
    }

    if (multiSelectEnabled) {
      action.classList.add("combined-issue-action");
      action.appendChild(createElement("span", "category-title", category.name));
      var issueLine = createElement("span", "combined-issue-line");
      issueLine.appendChild(createElement("span", "unused-state-label", "発券"));
      issueLine.appendChild(createElement("span", "unused-next-number", nextNumber == null ? "なし" : String(nextNumber)));
      action.appendChild(issueLine);
      action.appendChild(createElement("span", "unused-remaining-summary", "残り" + orders.unused.length + "枚"));
      section.appendChild(action);
      return section;
    }

    var topRow = createElement("span", "unused-button-top-row");
    topRow.appendChild(createElement("span", "unused-state-label", "発券"));
    var remainingSummary = createElement("span", "unused-remaining-summary", "残り" + orders.unused.length);
    topRow.appendChild(remainingSummary);
    action.appendChild(topRow);

    var content = createElement("span", "unused-button-content");
    content.appendChild(createElement("span", "unused-next-number", nextNumber == null ? "なし" : String(nextNumber)));
    action.appendChild(content);

    section.appendChild(action);
    return section;
  }

  function renderOrderSection(category, status, items) {
    var section = createElement("section", "state-section " + status + "-state");
    section.dataset.state = status;

    var header = createElement("div", "state-header");
    var title = createElement("h3", "state-title", stateTitle(status));
    if (multiSelectEnabled && status === "ready") {
      title.appendChild(createElement("span", "state-order-count", items.length + "件"));
    }
    header.appendChild(title);
    if (multiSelectEnabled && status === "ready") {
      var hint = createElement("span", "state-scroll-hint", "↓ 続きあり");
      hint.hidden = true;
      header.appendChild(hint);
    }
    section.appendChild(header);

    var list = createElement("div", "order-card-list");
    items.forEach(function (item) {
      list.appendChild(renderOrderButton(category, status, item));
    });

    section.appendChild(list);
    if (multiSelectEnabled && status === "ready") {
      list.addEventListener("scroll", function () { updateReadyScrollHint(section); }, { passive: true });
    }
    return section;
  }

  function updateReadyScrollHint(section) {
    var list = section.querySelector(".order-card-list");
    var hint = section.querySelector(".state-scroll-hint");
    if (hint) hint.hidden = !(list.clientHeight > 0 && list.scrollHeight - list.clientHeight - Math.max(0, list.scrollTop) > 2);
  }

  function updateReadyScrollHints() {
    if (!multiSelectEnabled) return;
    board.querySelectorAll(".ready-state").forEach(updateReadyScrollHint);
  }

  function renderCategory(category, orders) {
    var column = createElement("section", "category-column " + category.className);
    column.dataset.category = category.id;
    column.style.setProperty("--menu-color", category.color);
    column.style.setProperty("--menu-contrast", category.contrast);
    column.style.setProperty("--menu-soft", category.soft);

    column.setAttribute("aria-label", category.name);
    if (!multiSelectEnabled) column.appendChild(createElement("h2", "category-title", category.name));
    column.appendChild(renderUnusedSection(category, orders));
    column.appendChild(renderOrderSection(category, "preparing", orders.preparing));
    column.appendChild(renderOrderSection(category, "ready", orders.ready));

    return column;
  }

  function renderPickedUpCategory(category, orders) {
    var column = createElement(
      "section",
      "category-column picked-up-category-column " + category.className
    );
    column.dataset.category = category.id;
    column.style.setProperty("--menu-color", category.color);
    column.style.setProperty("--menu-contrast", category.contrast);
    column.style.setProperty("--menu-soft", category.soft);

    column.appendChild(createElement("h2", "category-title", category.name));
    column.appendChild(
      renderOrderSection(
        category,
        "picked_up",
        orders.picked_up.slice().reverse()
      )
    );

    return column;
  }

  function renderTransitionButton(config) {
    var label = multiSelectMode && selectedOrders.length > 0
      ? selectedOrders.length + "件を" + config.label : config.label;
    var button = createElement("button", config.className, label);
    button.id = config.id;
    button.type = "button";
    button.dataset.transitionAction = config.action;
    button.disabled = isApplyingTransition;
    return button;
  }

  function updateTransitionButtons(status) {
    var actionKeys = [];

    if (status === "preparing") {
      actionKeys = ["toUnused", "toReady"];
    } else if (status === "ready") {
      actionKeys = ["toPreparing", "toPickedUp"];
    } else if (status === "picked_up" && currentView === "picked_up") {
      actionKeys = ["restoreReady"];
    }

    moveActions.innerHTML = "";
    actionKeys.forEach(function (key) {
      moveActions.appendChild(renderTransitionButton(transitionActions[key]));
    });

    moveActions.classList.toggle("has-visible-actions", actionKeys.length > 1);
    moveActions.classList.toggle("has-single-action", actionKeys.length === 1);
    moveActions.classList.toggle("no-visible-actions", actionKeys.length === 0);
  }

  function updateOperationPanel(state) {
    if (clearSelectionButton) {
      clearSelectionButton.disabled = isApplyingTransition || selectedOrders.length === 0;
    }
    if (!normalizeSelectedOrder(state)) {
      selectedOrderText.textContent = selectionDialog ? "番号を選択" : multiSelectMode ? "同じ状態の番号を選択" : "選択されていません";
      selectedOrderText.title = "";
      updateSelectionDetails(state);
      updateTransitionButtons(null);
      return;
    }

    selectedOrderText.textContent = selectionDialog ? selectedOrders.length + "件選択中" : multiSelectMode
      ? stateTitle(selectedOrder.status) + " / " + selectedOrders.length + "件選択中"
      : selectedOrder.categoryName + " / " + stateTitle(selectedOrder.status) + " / " + selectedOrder.number;
    selectedOrderText.title = selectedOrders.map(function (order) { return order.categoryName + " " + order.number; }).join("、");
    updateSelectionDetails(state);
    updateTransitionButtons(selectedOrder.status);
  }

  function render() {
    if (gestures && gestures.isActive()) {
      return;
    }
    var state = stateApi.loadState();
    normalizeSelectedOrder(state);
    var visibleCategories = state.categories.filter(function (category) {
      return category.visible !== false;
    });
    [board, pickedUpBoard].forEach(function (root) {
      root.querySelectorAll(".order-card-list").forEach(function (list) {
        var key = root.id + ":" + list.closest(".category-column").dataset.category + ":" + list.closest(".state-section").dataset.state;
        if (list.clientHeight > 0) orderScrollPositions[key] = list.scrollTop;
      });
    });
    if (multiSelectEnabled) {
      if (readyScrollObserver) readyScrollObserver.disconnect();
    }
    board.innerHTML = "";
    pickedUpBoard.innerHTML = "";
    resetButton.disabled = isApplyingTransition;
    board.style.setProperty("--visible-category-count", String(Math.max(1, visibleCategories.length)));
    pickedUpBoard.style.setProperty(
      "--visible-category-count",
      String(Math.max(1, visibleCategories.length))
    );

    visibleCategories.forEach(function (category) {
      board.appendChild(renderCategory(category, state.orders[category.id]));
      pickedUpBoard.appendChild(
        renderPickedUpCategory(category, state.orders[category.id])
      );
    });

    board.hidden = currentView !== "orders";
    pickedUpView.hidden = currentView !== "picked_up";
    pickedUpViewButton.textContent = currentView === "picked_up"
      ? "注文番号管理へ戻る"
      : "受け取り済み番号";
    pickedUpViewButton.setAttribute(
      "aria-pressed",
      String(currentView === "picked_up")
    );
    updateOperationPanel(state);
    [board, pickedUpBoard].forEach(function (root) {
      root.querySelectorAll(".order-card-list").forEach(function (list) {
        var key = root.id + ":" + list.closest(".category-column").dataset.category + ":" + list.closest(".state-section").dataset.state;
        if (list.clientHeight > 0) list.scrollTop = orderScrollPositions[key] || 0;
      });
    });
    if (multiSelectEnabled) {
      board.querySelectorAll(".ready-state .order-card-list").forEach(function (list) {
        if (readyScrollObserver) readyScrollObserver.observe(list);
      });
      updateReadyScrollHints();
    }
  }

  function refreshFromServer() {
    if (isRefreshing || isApplyingTransition) {
      return;
    }
    isRefreshing = true;
    stateApi
      .refreshState()
      .then(function (state) {
        markConnectionSuccessful();
        if (failureReport && !failureReport.checking && (!failureReport.fresh || Number(failureReport.state.revision) !== Number(state.revision))) {
          failureReport.state = state;
          failureReport.fresh = true;
          failureReport.checkedAt = Date.now();
          renderFailureReport(failureReport);
        }
      })
      .catch(function (error) {
        setConnectionStatus("disconnected", error.message || "サーバーに接続できません");
        if (failureReport && !failureReport.checking) {
          failureReport.fresh = false;
          renderFailureReport(failureReport);
        }
      })
      .finally(function () {
        isRefreshing = false;
      });
  }

  function handleBoardClick(event) {
    if (isApplyingTransition) {
      return;
    }
    var nextAction = closestWithin(event.target, "[data-action='next-to-preparing']", board);
    if (nextAction) {
      event.preventDefault();
      moveNextUnusedToPreparing(nextAction.dataset.categoryId);
      return;
    }

    var orderButton = closestWithin(event.target, "[data-action='select-order']", board);
    if (orderButton) {
      event.preventDefault();
      selectOrder(orderButton.dataset.categoryId, orderButton.dataset.status, orderButton.dataset.number);
    }
  }

  function handlePickedUpBoardClick(event) {
    if (isApplyingTransition) {
      return;
    }
    var orderButton = closestWithin(
      event.target,
      "[data-action='select-order']",
      pickedUpBoard
    );
    if (orderButton) {
      event.preventDefault();
      selectOrder(
        orderButton.dataset.categoryId,
        orderButton.dataset.status,
        orderButton.dataset.number
      );
    }
  }

  function openPickedUpView() {
    currentView = "picked_up";
    clearSelectionOnly();
    closeSettingsMenu();
    render();
    pickedUpViewButton.focus();
  }

  function closePickedUpView() {
    currentView = "orders";
    clearSelectionOnly();
    render();
    settingsButton.focus();
  }

  function setSettingsMenuOpen(isOpen) {
    settingsMenu.hidden = !isOpen;
    settingsButton.setAttribute("aria-expanded", String(isOpen));
  }

  function closeSettingsMenu() {
    setSettingsMenuOpen(false);
  }

  function categoryTicketCount(state, category) {
    if (category.ticketCount != null) {
      return Number(category.ticketCount);
    }
    var orders = getCategoryOrders(state, category.id);
    return orders
      ? ["unused", "preparing", "ready", "picked_up"].reduce(function (total, status) {
          return total + orders[status].length;
        }, 0)
      : 25;
  }

  function renderTicketLimitFields() {
    var state = stateApi.loadState();
    ticketLimitBaseline = {};
    state.categories.forEach(function (category) {
      ticketLimitBaseline[category.id] = categoryTicketCount(state, category);
    });
    ticketLimitFields.innerHTML = "";
    state.categories.forEach(function (category) {
      var field = createElement("div", "ticket-limit-field " + category.className);
      field.appendChild(createElement("span", "ticket-limit-category", category.name));

      var input = createElement("input", "ticket-limit-input");
      input.id = "ticketLimit-" + category.id;
      input.name = category.id;
      input.type = "number";
      input.min = "0";
      input.max = String(MAX_TICKET_COUNT);
      input.step = "1";
      input.inputMode = "numeric";
      input.setAttribute("aria-label", category.name + "の発券枚数");
      input.classList.add("ticket-limit-value");
      input.value = String(categoryTicketCount(state, category));

      var stepper = createElement("div", "ticket-limit-stepper");
      stepper.setAttribute("role", "group");
      stepper.setAttribute("aria-label", category.name + "の発券枚数");

      var decrementFiveButton = createElement("button", "ticket-limit-step-button ticket-limit-step-button-wide", "−5");
      decrementFiveButton.type = "button";
      decrementFiveButton.dataset.ticketLimitChange = "-5";
      decrementFiveButton.setAttribute("aria-label", category.name + "の枚数を5枚減らす");

      var decrementButton = createElement("button", "ticket-limit-step-button", "−");
      decrementButton.type = "button";
      decrementButton.dataset.ticketLimitChange = "-1";
      decrementButton.setAttribute("aria-label", category.name + "の枚数を1枚減らす");

      var incrementButton = createElement("button", "ticket-limit-step-button", "+");
      incrementButton.type = "button";
      incrementButton.dataset.ticketLimitChange = "1";
      incrementButton.setAttribute("aria-label", category.name + "の枚数を1枚増やす");

      var incrementFiveButton = createElement("button", "ticket-limit-step-button ticket-limit-step-button-wide", "+5");
      incrementFiveButton.type = "button";
      incrementFiveButton.dataset.ticketLimitChange = "5";
      incrementFiveButton.setAttribute("aria-label", category.name + "の枚数を5枚増やす");

      decrementFiveButton.disabled = Number(input.value) <= 0;
      decrementButton.disabled = Number(input.value) <= 0;
      incrementButton.disabled = Number(input.value) >= MAX_TICKET_COUNT;
      incrementFiveButton.disabled = Number(input.value) >= MAX_TICKET_COUNT;
      stepper.appendChild(decrementFiveButton);
      stepper.appendChild(decrementButton);
      stepper.appendChild(input);
      stepper.appendChild(incrementButton);
      stepper.appendChild(incrementFiveButton);
      field.appendChild(stepper);
      ticketLimitFields.appendChild(field);
    });
  }

  function setTicketLimitError(message) {
    ticketLimitError.textContent = message || "";
    ticketLimitError.hidden = !message;
  }

  function openTicketLimitModal() {
    renderTicketLimitFields();
    setTicketLimitError("");
    ticketLimitModal.hidden = false;
    closeSettingsMenu();
    var firstStepButton = ticketLimitFields.querySelector(".ticket-limit-step-button:not(:disabled)");
    if (firstStepButton) {
      firstStepButton.focus();
    }
  }

  function closeTicketLimitModal() {
    if (isApplyingTransition) {
      return;
    }
    ticketLimitModal.hidden = true;
    setTicketLimitError("");
    settingsButton.focus();
  }

  function readTicketLimitsFromForm() {
    var limits = {};
    stateApi.loadState().categories.forEach(function (category) {
      var input = ticketLimitFields.querySelector("[name='" + category.id + "']");
      var value = input ? Number(input.value) : NaN;
      if (!input || input.value.trim() === "" || !Number.isInteger(value) || value < 0 || value > MAX_TICKET_COUNT) {
        throw new Error(category.name + "の枚数は0から45で入力してください。");
      }
      limits[category.id] = value;
    });
    return limits;
  }

  function renderCategoryVisibilityFields() {
    var state = stateApi.loadState();
    categoryVisibilityBaseline = {};
    state.categories.forEach(function (category) {
      categoryVisibilityBaseline[category.id] = category.visible !== false;
    });
    categoryVisibilityFields.innerHTML = "";

    state.categories.forEach(function (category) {
      var field = createElement("label", "category-visibility-field " + category.className);
      var categoryName = createElement("span", "category-visibility-name", category.name);
      var control = createElement("span", "category-visibility-control");
      var input = createElement("input", "category-visibility-checkbox");
      var stateText = createElement(
        "span",
        "category-visibility-state",
        category.visible === false ? "非表示" : "表示"
      );

      input.type = "checkbox";
      input.name = category.id;
      input.checked = category.visible !== false;
      input.setAttribute("aria-label", category.name + "を表示する");
      control.appendChild(input);
      control.appendChild(stateText);
      field.appendChild(categoryName);
      field.appendChild(control);
      categoryVisibilityFields.appendChild(field);
    });
  }

  function setCategoryVisibilityError(message) {
    categoryVisibilityError.textContent = message || "";
    categoryVisibilityError.hidden = !message;
  }

  function openCategoryVisibilityModal() {
    renderCategoryVisibilityFields();
    setCategoryVisibilityError("");
    categoryVisibilityModal.hidden = false;
    closeSettingsMenu();
    var firstCheckbox = categoryVisibilityFields.querySelector(".category-visibility-checkbox");
    if (firstCheckbox) {
      firstCheckbox.focus();
    }
  }

  function closeCategoryVisibilityModal() {
    if (isApplyingTransition) {
      return;
    }
    categoryVisibilityModal.hidden = true;
    setCategoryVisibilityError("");
    settingsButton.focus();
  }

  function readCategoryVisibilityFromForm() {
    var visibility = {};
    stateApi.loadState().categories.forEach(function (category) {
      var input = categoryVisibilityFields.querySelector("[name='" + category.id + "']");
      visibility[category.id] = Boolean(input && input.checked);
    });
    return visibility;
  }

  board.addEventListener("click", handleBoardClick);
  pickedUpBoard.addEventListener("click", handlePickedUpBoardClick);

  moveActions.addEventListener("click", function (event) {
    if (isApplyingTransition) {
      return;
    }
    var button = closestWithin(event.target, "[data-transition-action]", moveActions);
    if (!button) {
      return;
    }

    event.preventDefault();

    if (button.dataset.transitionAction === "to-ready") {
      moveSelectedToReady();
    } else if (button.dataset.transitionAction === "to-unused") {
      moveSelectedToUnused();
    } else if (button.dataset.transitionAction === "to-picked-up") {
      moveSelectedToPickedUp();
    } else if (button.dataset.transitionAction === "to-preparing") {
      moveSelectedToPreparing();
    } else if (button.dataset.transitionAction === "restore-ready") {
      moveSelectedPickedUpToReady();
    }
  });

  settingsButton.addEventListener("click", function (event) {
    event.stopPropagation();
    setSettingsMenuOpen(settingsMenu.hidden);
  });

  settingsMenu.addEventListener("click", function (event) {
    event.stopPropagation();
  });

  ticketLimitButton.addEventListener("click", function () {
    openTicketLimitModal();
  });

  categoryVisibilityButton.addEventListener("click", function () {
    openCategoryVisibilityModal();
  });

  pickedUpViewButton.addEventListener("click", function () {
    if (currentView === "picked_up") {
      closePickedUpView();
    } else {
      openPickedUpView();
    }
  });

  ticketLimitCancelButton.addEventListener("click", closeTicketLimitModal);

  ticketLimitFields.addEventListener("click", function (event) {
    var button = event.target.closest("[data-ticket-limit-change]");
    if (!button || button.disabled) {
      return;
    }

    var field = button.closest(".ticket-limit-field");
    var input = field ? field.querySelector(".ticket-limit-input") : null;
    if (!input) {
      return;
    }

    var nextValue = Math.max(0, Math.min(MAX_TICKET_COUNT, Number(input.value) + Number(button.dataset.ticketLimitChange)));
    input.value = String(nextValue);

    field.querySelectorAll("[data-ticket-limit-change]").forEach(function (stepButton) {
      var change = Number(stepButton.dataset.ticketLimitChange);
      stepButton.disabled = change < 0 ? nextValue <= 0 : nextValue >= MAX_TICKET_COUNT;
    });
  });

  ticketLimitFields.addEventListener("input", function (event) {
    if (!event.target.matches(".ticket-limit-input")) return;
    var value = Number(event.target.value);
    event.target.closest(".ticket-limit-field").querySelectorAll("[data-ticket-limit-change]").forEach(function (button) {
      button.disabled = Number(button.dataset.ticketLimitChange) < 0 ? value <= 0 : value >= MAX_TICKET_COUNT;
    });
    setTicketLimitError("");
  });

  ticketLimitModal.addEventListener("click", function (event) {
    if (event.target === ticketLimitModal) {
      closeTicketLimitModal();
    }
  });

  categoryVisibilityFields.addEventListener("change", function (event) {
    var input = event.target.closest(".category-visibility-checkbox");
    if (!input) {
      return;
    }
    var stateText = input.parentElement.querySelector(".category-visibility-state");
    if (stateText) {
      stateText.textContent = input.checked ? "表示" : "非表示";
    }
    if (categoryVisibilityFields.querySelector(".category-visibility-checkbox:checked")) {
      setCategoryVisibilityError("");
    }
  });

  categoryVisibilityCancelButton.addEventListener("click", closeCategoryVisibilityModal);

  categoryVisibilityModal.addEventListener("click", function (event) {
    if (event.target === categoryVisibilityModal) {
      closeCategoryVisibilityModal();
    }
  });

  ticketLimitForm.addEventListener("submit", function (event) {
    event.preventDefault();
    if (isApplyingTransition) {
      return;
    }

    var limits;
    try {
      limits = readTicketLimitsFromForm();
    } catch (error) {
      setTicketLimitError(error.message);
      return;
    }

    setTicketLimitError("");
    ticketLimitSaveButton.disabled = true;
    runTransition(function () {
      return stateApi.setTicketLimits(limits, ticketLimitBaseline).then(function () {
        clearSelectionOnly();
      });
    }, {
      successMessage: "商品種類ごとの発券枚数を変更しました",
      onError: function (error) {
        setTicketLimitError(error.message || "発券枚数を変更できませんでした。");
      }
    }).then(function (success) {
      if (success) {
        ticketLimitModal.hidden = true;
      }
    }).finally(function () {
      ticketLimitSaveButton.disabled = false;
    });
  });

  categoryVisibilityForm.addEventListener("submit", function (event) {
    event.preventDefault();
    if (isApplyingTransition) {
      return;
    }

    var visibility = readCategoryVisibilityFromForm();
    var hasVisibleCategory = Object.keys(visibility).some(function (categoryId) {
      return visibility[categoryId];
    });
    if (!hasVisibleCategory) {
      setCategoryVisibilityError("少なくとも1つの商品種類を表示してください。");
      var firstCheckbox = categoryVisibilityFields.querySelector(
        ".category-visibility-checkbox"
      );
      if (firstCheckbox) {
        firstCheckbox.focus();
      }
      return;
    }

    setCategoryVisibilityError("");
    categoryVisibilitySaveButton.disabled = true;
    runTransition(function () {
      return stateApi.setCategoryVisibility(visibility, categoryVisibilityBaseline).then(function () {
        clearSelectionOnly();
      });
    }, {
      successMessage: "商品種類の表示設定を変更しました",
      onError: function (error) {
        setCategoryVisibilityError(error.message || "商品種類の表示設定を変更できませんでした。");
      }
    }).then(function (success) {
      if (success) {
        categoryVisibilityModal.hidden = true;
      }
    }).finally(function () {
      categoryVisibilitySaveButton.disabled = false;
    });
  });

  document.addEventListener("click", function () {
    closeSettingsMenu();
  });

  document.addEventListener("keydown", function (event) {
    if (failureDialog && failureDialog.open) return;
    if (selectionDialog && selectionDialog.open) return;
    if (event.key === "Escape") {
      if (!ticketLimitModal.hidden) {
        closeTicketLimitModal();
        return;
      }
      if (!categoryVisibilityModal.hidden) {
        closeCategoryVisibilityModal();
        return;
      }
      if (multiSelectMode && selectedOrders.length && !isApplyingTransition) {
        clearSelectionOnly();
        render();
        return;
      }
      if (currentView === "picked_up") {
        closePickedUpView();
        return;
      }
      closeSettingsMenu();
    }
  });

  resetButton.addEventListener("click", function () {
    if (isApplyingTransition) {
      return;
    }
    var confirmed = window.confirm("全カテゴリの番号を初期状態に戻します。よろしいですか？");
    if (!confirmed) {
      return;
    }

    runTransition(function () {
      return stateApi.resetState().then(function () {
        clearSelectionOnly();
        closeSettingsMenu();
      });
    }, {
      isReset: true,
      successMessage: "全カテゴリを初期状態に戻しました"
    });
  });

  stateApi.subscribe(function () {
    if (!isApplyingTransition) {
      render();
    }
  });

  initializeMultiSelection();
  initializeSelectionDetails();
  initializeFailureDialog();

  if (gestures) {
    gestures.attach({
      board: board,
      pickedUpBoard: pickedUpBoard,
      pickedUpTarget: pickedUpViewButton,
      isBusy: function () { return isApplyingTransition; },
      render: render,
      select: selectOrder,
      hasSelection: function () { return selectedOrders.length > 0; },
      clearSelection: function () { clearSelectionOnly(); hideNotification(); render(); },
      isMultiSelectMode: function () { return multiSelectMode; },
      getDragSources: function (source) {
        if (!multiSelectMode) return [source];
        if (selectedOrder && selectedOrder.status !== source.status) return [];
        var sources = isSelected(source.categoryId, source.status, source.number)
          ? selectedOrders : selectedOrders.concat(source);
        return sources.map(function (order) { return Object.assign({}, order); });
      },
      beginDrag: function (sources) {
        if (multiSelectMode) {
          selectedOrders = sources.slice();
          selectedOrder = selectedOrders[0] || null;
        }
      },
      move: function (sources, destination) { return moveOrders(Array.isArray(sources) ? sources : [sources], destination); }
    });
  }

  setConnectionStatus("checking");
  render();
  refreshFromServer();
  window.setInterval(refreshFromServer, stateApi.pollingIntervalMs);
  window.setInterval(checkConnectionFreshness, 1000);
  if (multiSelectEnabled) window.addEventListener("resize", updateReadyScrollHints);
})();
