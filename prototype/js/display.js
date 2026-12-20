(function () {
  "use strict";

  var stateApi = window.CafeOrderState;
  var trialUi = window.CafeUiTrial && window.CafeUiTrial.enabled ? window.CafeUiTrial : null;
  var displayDefaults = window.CAFE_DISPLAY_DEFAULTS || {};
  var layout = displayDefaults.layout || new URLSearchParams(window.location.search).get("layout");
  var preparingColumns = layout === "4x5" ? 4 : 2;
  var usesPackedLayout = layout === "4x5" || layout === "2x5";
  if (usesPackedLayout) {
    document.querySelector(".status-screen").classList.add("monitor-packed");
    document.querySelector(".status-screen").style.setProperty("--preparing-columns", preparingColumns);
    if ((displayDefaults.color || new URLSearchParams(window.location.search).get("color")) === "text") {
      document.querySelector(".status-screen").classList.add("monitor-text-color");
    }
  }
  var preparingList = document.getElementById("preparingList");
  var readyList = document.getElementById("readyList");
  var readyAnnouncement = document.getElementById("readyAnnouncement");
  var readyAnnouncementCategory = document.getElementById("readyAnnouncementCategory");
  var readyAnnouncementNumber = document.getElementById("readyAnnouncementNumber");
  var speech = window.speechSynthesis;
  var speechSupported = speech && typeof window.SpeechSynthesisUtterance === "function";
  var speechVoice = null;
  var finishCurrentSpeech = null;
  var audioEnableButton = document.getElementById("audioEnableButton");
  var audioStatus = document.getElementById("audioStatus");
  var serverConnectionPanel = document.getElementById("serverConnectionPanel");
  var connectionStatus = document.getElementById("connectionStatus");
  var connectionMessage = document.getElementById("connectionMessage");
  var connectionUpdatedAt = document.getElementById("connectionUpdatedAt");
  var announcementQueue = [];
  var announcementTimer = null;
  var announcementFinishTimer = null;
  var announcementGapTimer = null;
  var activeAnnouncement = null;
  var announcementMinElapsed = false;
  var announcementAudioFinished = true;
  var announcementPlaybackId = 0;
  var pendingAudioAnnouncements = {};
  var isEnablingAudio = false;
  var audioHasPlayed = false;
  var currentReadyOrders = {};
  var readyReminderTimers = {};
  var remindedReadyCycles = {};
  var announcementHistoryKey = "cafe-announcements-v1:" + new URL(stateApi.apiBase || "../api", window.location.href).pathname;
  var announcementHistory = loadAnnouncementHistory();
  var lastEventId = null;
  var isPollingRemote = false;
  var hasInitializedRemote = false;
  var reminderPrioritySyncRequested = false;
  var reminderPrioritySyncPassed = false;
  var visiblePreparingCount = 0;
  var visibleReadyCount = 0;
  var preparingSizingFrame = null;
  var readySizingFrame = null;
  var connectionStartedAt = Date.now();
  var lastSuccessfulFetchAt = null;
  var connectionState = "checking";
  var CONNECTION_TIMEOUT_MS = Number(stateApi.requestTimeoutMs || 5000);
  var ANNOUNCEMENT_MIN_DISPLAY_MS = 4300;
  var ANNOUNCEMENT_AUDIO_TAIL_MS = 350;
  var ANNOUNCEMENT_QUEUE_GAP_MS = 750;
  var READY_REMINDER_DELAY_MS = 60 * 1000;
  var READY_REMINDER_RETRY_MS = 1000;
  var AUDIO_STALL_TIMEOUT_MS = 8000;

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

  function renderOrderRow(order) {
    var row = createElement("li", "order-row " + order.categoryClassName);
    row.setAttribute("aria-label", order.categoryName + " " + order.number);
    row.style.setProperty("--menu-color", order.categoryColor);
    row.style.setProperty("--menu-contrast", order.categoryContrast);
    row.style.setProperty("--menu-soft", order.categorySoft);

    var product = createElement("span", "product-label", order.categoryName);

    row.appendChild(product);
    row.appendChild(createElement("span", "order-number", String(order.number)));
    return row;
  }

  function fitPackedOrderText(list) {
    if (trialUi) { trialUi.fitText(list); return; }
    var context = document.createElement("canvas").getContext("2d");
    list.querySelectorAll(".product-label, .order-number, .ready-announcement-category, .ready-announcement-number").forEach(function (label) {
      if (label.querySelector("svg")) return;
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      var text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.textContent = label.textContent;
      text.setAttribute("font-size", "100");
      text.setAttribute("fill", "currentColor");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.appendChild(text);
      label.replaceChildren(svg);
      // Use the actual glyph bounds, excluding the font's invisible line spacing.
      var style = window.getComputedStyle(text);
      context.font = style.fontWeight + " 100px " + style.fontFamily;
      var metrics = context.measureText(text.textContent);
      svg.setAttribute("viewBox", [
        -metrics.actualBoundingBoxLeft - 1,
        -metrics.actualBoundingBoxAscent - 1,
        metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight + 2,
        metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + 2
      ].join(" "));
    });
  }

  function renderEmpty(text) {
    return createElement("li", "monitor-empty-state", text);
  }

  function readyKey(order) {
    return order.orderId || order.categoryId + ":" + order.number;
  }

  function readyCycleKey(order) {
    return readyKey(order) + ":" + String(order.readyAt || order.updatedAt || "");
  }

  function loadAnnouncementHistory() {
    try {
      var saved = JSON.parse(window.sessionStorage.getItem(announcementHistoryKey) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch (error) {
      return {};
    }
  }

  function recordAnnouncement(order, field) {
    var cycleKey = readyCycleKey(order);
    var entry = announcementHistory[cycleKey] || {};
    entry[field] = Date.now();
    entry.updatedAt = Date.now();
    announcementHistory[cycleKey] = entry;
    // Keep reload protection bounded, including the maximum 100 live orders.
    Object.keys(announcementHistory).sort(function (a, b) {
      return announcementHistory[b].updatedAt - announcementHistory[a].updatedAt;
    }).slice(200).forEach(function (key) { delete announcementHistory[key]; });
    saveAnnouncementHistory();
  }

  function saveAnnouncementHistory() {
    try {
      window.sessionStorage.setItem(announcementHistoryKey, JSON.stringify(announcementHistory));
    } catch (error) {
      // Announcements still work if browser storage is unavailable.
    }
  }

  function sortByOldestStatus(orders, sequenceField, timestampField) {
    return orders.slice().sort(function (a, b) {
      var aSequence = Number(a[sequenceField]);
      var bSequence = Number(b[sequenceField]);

      if (Number.isFinite(aSequence) && Number.isFinite(bSequence) && aSequence !== bSequence) {
        return aSequence - bSequence;
      }

      return String(a[timestampField] || a.updatedAt || "").localeCompare(
        String(b[timestampField] || b.updatedAt || "")
      );
    });
  }

  function clearReadyListSizing() {
    [
      "--completed-item-height",
      "--completed-item-gap",
      "--completed-label-font-size",
      "--completed-number-font-size",
      "--completed-item-padding-y",
      "--completed-item-border-width"
    ].forEach(function (propertyName) {
      readyList.style.removeProperty(propertyName);
    });
  }

  function clearPreparingListSizing() {
    [
      "--preparing-item-height",
      "--preparing-item-gap",
      "--preparing-label-font-size",
      "--preparing-number-font-size",
      "--preparing-item-padding-y",
      "--preparing-item-border-width"
    ].forEach(function (propertyName) {
      preparingList.style.removeProperty(propertyName);
    });
  }

  function fitOrderTextSizes(
    list,
    labelProperty,
    numberProperty,
    desiredLabelFontSize,
    desiredNumberFontSize
  ) {
    list.style.setProperty(labelProperty, desiredLabelFontSize + "px");
    list.style.setProperty(numberProperty, desiredNumberFontSize + "px");

    Array.prototype.forEach.call(
      list.querySelectorAll(".order-row"),
      function (row) {
        var rowStyle = window.getComputedStyle(row);
        var product = row.querySelector(".product-label");
        var number = row.querySelector(".order-number");
        var availableWidth;
        var availableHeight;
        var labelFontSize;
        var numberFontSize;
        var labelHeight;
        var numberHeight;
        var range = document.createRange();

        function fitWidth(element, fontSize) {
          element.style.fontSize = fontSize + "px";
          range.selectNodeContents(element);
          var width = range.getBoundingClientRect().width;
          return width > availableWidth ? fontSize * availableWidth / width : fontSize;
        }

        if (!product || !number) {
          return;
        }

        availableWidth =
          row.clientWidth -
          parseFloat(rowStyle.paddingLeft || 0) -
          parseFloat(rowStyle.paddingRight || 0) -
          1;
        availableHeight = row.clientHeight -
          parseFloat(rowStyle.paddingTop || 0) -
          parseFloat(rowStyle.paddingBottom || 0) -
          parseFloat(rowStyle.rowGap || 0) - 1;

        // Fit each category independently, then give the number the remaining height.
        labelFontSize = fitWidth(product, desiredLabelFontSize);
        product.style.fontSize = labelFontSize + "px";
        range.selectNodeContents(product);
        labelHeight = range.getBoundingClientRect().height;
        product.style.lineHeight = labelHeight + "px";
        numberFontSize = fitWidth(number, desiredNumberFontSize);
        number.style.fontSize = numberFontSize + "px";
        range.selectNodeContents(number);
        numberHeight = range.getBoundingClientRect().height;
        if (numberHeight > availableHeight - labelHeight) {
          numberFontSize *= Math.max(0.1, availableHeight - labelHeight) / numberHeight;
          number.style.fontSize = numberFontSize + "px";
        }
        number.style.lineHeight = Math.max(0.1, availableHeight - labelHeight) + "px";
      }
    );

  }

  function updatePreparingListSizing() {
    var count = visiblePreparingCount;
    var slotCount;
    var listStyle;
    var firstRow;
    var availableHeight;
    var baseGap;
    var gap;
    var itemHeight;
    var borderWidth;
    var paddingY;
    var contentHeight;
    var numberFontSize;
    var labelFontSize;

    clearPreparingListSizing();

    if (trialUi) { trialUi.sizeList(preparingList, "preparing", usesPackedLayout, preparingColumns); return; }

    if (usesPackedLayout) {
      preparingList.style.setProperty("--preparing-columns", Math.max(preparingColumns, Math.ceil(count / 5)));
    }

    if (count <= 0) {
      return;
    }

    firstRow = preparingList.querySelector(".order-row");
    if (!firstRow || preparingList.clientHeight <= 0) {
      return;
    }

    listStyle = window.getComputedStyle(preparingList);
    availableHeight =
      preparingList.clientHeight -
      parseFloat(listStyle.paddingTop || 0) -
      parseFloat(listStyle.paddingBottom || 0);
    baseGap = parseFloat(listStyle.rowGap || 0);

    // Comparison layouts keep five rows and grow horizontally, five orders per column.
    slotCount = usesPackedLayout ? 5 : Math.max(Math.ceil(count / preparingColumns), 2);
    gap = Math.min(
      baseGap,
      Math.max(0.25, baseGap * Math.pow(2 / slotCount, 1.15))
    );
    itemHeight =
      (availableHeight - gap * (slotCount - 1)) / slotCount - 0.02;
    if (usesPackedLayout) {
      gap = 4;
      itemHeight = (availableHeight - gap * (slotCount - 1)) / slotCount - 0.02;
    } else {
      itemHeight = Math.min(
        itemHeight,
        (preparingList.clientWidth -
          parseFloat(listStyle.paddingLeft || 0) -
          parseFloat(listStyle.paddingRight || 0) - gap) / 2
      );
    }
    itemHeight = Math.max(0.8, itemHeight);
    borderWidth = Math.min(2, Math.max(0.2, itemHeight * 0.055));
    paddingY = 0;
    contentHeight = Math.max(0.5, itemHeight - borderWidth * 2 - paddingY * 2 - Math.min(4, itemHeight * 0.025));
    labelFontSize = contentHeight * (usesPackedLayout ? 0.29 : 0.20);
    numberFontSize = contentHeight * (usesPackedLayout ? 1.2 : 0.78);

    preparingList.style.setProperty("--preparing-item-height", itemHeight + "px");
    preparingList.style.setProperty("--preparing-item-gap", gap + "px");
    preparingList.style.setProperty(
      "--preparing-label-font-size",
      labelFontSize + "px"
    );
    preparingList.style.setProperty(
      "--preparing-number-font-size",
      numberFontSize + "px"
    );
    preparingList.style.setProperty("--preparing-item-padding-y", paddingY + "px");
    preparingList.style.setProperty(
      "--preparing-item-border-width",
      borderWidth + "px"
    );
    if (usesPackedLayout) {
      fitPackedOrderText(preparingList);
    } else {
      fitOrderTextSizes(
        preparingList,
        "--preparing-label-font-size",
        "--preparing-number-font-size",
        labelFontSize,
        numberFontSize
      );
    }
  }

  function schedulePreparingListSizing() {
    if (preparingSizingFrame != null) {
      window.cancelAnimationFrame(preparingSizingFrame);
    }

    preparingSizingFrame = window.requestAnimationFrame(function () {
      preparingSizingFrame = null;
      updatePreparingListSizing();
    });
  }

  function updateReadyListSizing() {
    var count = visibleReadyCount;
    var slotCount;
    var listStyle;
    var firstRow;
    var availableHeight;
    var baseGap;
    var gap;
    var itemHeight;
    var borderWidth;
    var paddingY;
    var contentHeight;
    var numberFontSize;
    var labelFontSize;

    clearReadyListSizing();

    if (trialUi) { trialUi.sizeList(readyList, "ready", usesPackedLayout, 3); return; }

    if (usesPackedLayout) {
      readyList.style.setProperty("--completed-columns", Math.min(5, Math.max(3, Math.ceil(count / 2))));
      readyList.style.setProperty("--completed-rows", Math.max(2, Math.ceil(count / 5)));
    }

    if (count <= 0) {
      return;
    }

    firstRow = readyList.querySelector(".order-row");
    if (!firstRow || readyList.clientHeight <= 0) {
      return;
    }

    listStyle = window.getComputedStyle(readyList);
    availableHeight =
      readyList.clientHeight -
      parseFloat(listStyle.paddingTop || 0) -
      parseFloat(listStyle.paddingBottom || 0);
    baseGap = parseFloat(listStyle.rowGap || 0);

    // Add columns up to five, then grow rows so completed labels do not become too narrow.
    slotCount = usesPackedLayout ? Math.max(2, Math.ceil(count / 5)) : Math.max(Math.ceil(count / 3), 2);
    gap = Math.min(
      baseGap,
      Math.max(0.25, baseGap * Math.pow(2 / slotCount, 1.15))
    );
    itemHeight =
      (availableHeight - gap * (slotCount - 1)) / slotCount - 0.02;
    itemHeight = Math.min(
      itemHeight,
      (readyList.clientWidth -
        parseFloat(listStyle.paddingLeft || 0) -
        parseFloat(listStyle.paddingRight || 0) - gap * 2) / 3
    );
    itemHeight = Math.max(0.8, itemHeight);
    borderWidth = Math.min(3, Math.max(0.2, itemHeight * 0.045));
    paddingY = 0;
    contentHeight = Math.max(0.5, itemHeight - borderWidth * 2 - paddingY * 2 - Math.min(4, itemHeight * 0.025));
    labelFontSize = contentHeight * 0.20;
    numberFontSize = contentHeight * 0.78;

    readyList.style.setProperty("--completed-item-height", itemHeight + "px");
    readyList.style.setProperty("--completed-item-gap", gap + "px");
    readyList.style.setProperty(
      "--completed-label-font-size",
      labelFontSize + "px"
    );
    readyList.style.setProperty(
      "--completed-number-font-size",
      numberFontSize + "px"
    );
    readyList.style.setProperty("--completed-item-padding-y", paddingY + "px");
    readyList.style.setProperty(
      "--completed-item-border-width",
      borderWidth + "px"
    );
    if (usesPackedLayout) {
      fitPackedOrderText(readyList);
    } else {
      fitOrderTextSizes(
        readyList,
        "--completed-label-font-size",
        "--completed-number-font-size",
        labelFontSize,
        numberFontSize
      );
    }
  }

  function scheduleReadyListSizing() {
    if (readySizingFrame != null) {
      window.cancelAnimationFrame(readySizingFrame);
    }

    readySizingFrame = window.requestAnimationFrame(function () {
      readySizingFrame = null;
      updateReadyListSizing();
    });
  }

  function setAudioStatus(message) {
    if (audioStatus) {
      audioStatus.textContent = message;
    }
  }

  function showAudioEnableButton(message) {
    if (audioEnableButton) {
      audioEnableButton.disabled = false;
      audioEnableButton.hidden = false;
      audioEnableButton.textContent = audioHasPlayed || Object.keys(pendingAudioAnnouncements).length ? "音声を再開" : "音声を開始";
    }
    if (audioStatus) audioStatus.classList.add("has-audio-issue");
    setAudioStatus(message || "音声を有効にしてください");
  }

  function markAudioEnabled() {
    audioHasPlayed = true;
    if (Object.keys(pendingAudioAnnouncements).length) {
      showAudioEnableButton("流せなかった案内があります。ボタンを押すと再案内します。");
      return;
    }
    if (audioEnableButton) {
      audioEnableButton.disabled = false;
      audioEnableButton.hidden = true;
    }
    if (audioStatus) audioStatus.classList.remove("has-audio-issue");
    setAudioStatus("音声オン");
  }

  function refreshClearedAudioWarning(previousCount) {
    if (previousCount && !Object.keys(pendingAudioAnnouncements).length && audioEnableButton && !audioEnableButton.hidden) {
      showAudioEnableButton("再案内する番号はありません。ボタンを押して音声を開始してください。");
    }
  }

  function speak(message) {
    return new Promise(function (resolve) {
      var utterance = new window.SpeechSynthesisUtterance(message);
      utterance.voice = speechVoice;
      utterance.lang = speechVoice.lang;

      var timeout = window.setTimeout(function () {
        finish("error");
        speech.cancel();
      }, 10000);

      function finish(status) {
        if (finishCurrentSpeech !== finish) {
          return;
        }
        finishCurrentSpeech = null;
        window.clearTimeout(timeout);
        resolve(status);
      }

      finishCurrentSpeech = finish;
      utterance.onend = function () { finish("ended"); };
      utterance.onerror = function (event) {
        finish(event.error === "not-allowed" ? "blocked" : "error");
      };
      try {
        speech.speak(utterance);
      } catch (error) {
        finish("error");
      }
    });
  }

  function playAnnouncementAudio(order) {
    if (!speechSupported) {
      return Promise.resolve("cancelled");
    }
    if (!speechVoice) {
      return Promise.resolve("blocked");
    }

    var prefix = order.announcementType === "reminder" ? "再度ご案内します。" : "";
    var message = order.categoryName + "、" + order.number + "番のお客様。お受け取りください。";
    return speak(prefix + message);
  }

  function stopAnnouncementAudio() {
    if (finishCurrentSpeech) {
      finishCurrentSpeech("cancelled");
      speech.cancel();
    }
  }

  function enableCompletionAudio() {
    if (isEnablingAudio) return;
    if (activeAnnouncement && !announcementAudioFinished) {
      showAudioEnableButton("現在の案内が終わってから、もう一度押してください。");
      return;
    }
    speechVoice = speech.getVoices().find(function (voice) {
      return voice.localService && /^ja(?:-|$)/i.test(voice.lang);
    });
    if (!speechVoice) {
      showAudioEnableButton("この端末で利用できる日本語の読み上げ音声がありません。");
      return;
    }

    isEnablingAudio = true;
    if (audioEnableButton) {
      audioEnableButton.disabled = true;
    }

    speak("音声案内を開始します。").then(function (status) {
      isEnablingAudio = false;
      if (status !== "ended") {
        speechVoice = null;
        showAudioEnableButton("読み上げを開始できませんでした。ボタンを押して再試行してください。");
        showNextAnnouncement();
        return;
      }

      markAudioEnabled();
      Object.keys(pendingAudioAnnouncements).forEach(function (key) {
        var order = pendingAudioAnnouncements[key];
        var latest = currentReadyOrders[readyKey(order)];
        if (!latest || readyCycleKey(latest) !== key) {
          delete pendingAudioAnnouncements[key];
          return;
        }
        if (!hasPendingAnnouncementForOrder(order)) {
          announcementQueue.push(Object.assign({}, order));
        }
      });
      if (activeAnnouncement && activeAnnouncement.audioFailed) {
        startAnnouncementAudio(activeAnnouncement);
      }
      markAudioEnabled();
      showNextAnnouncement();
    });
  }

  function hideAnnouncement() {
    readyAnnouncement.hidden = true;
    readyAnnouncement.className = "ready-announcement";
    readyAnnouncementCategory.textContent = "";
    readyAnnouncementNumber.textContent = "";
  }

  function finishAnnouncementIfReady() {
    if (
      !activeAnnouncement ||
      !announcementMinElapsed ||
      !announcementAudioFinished
    ) {
      return;
    }

    if (announcementFinishTimer != null) {
      return;
    }

    var finishingAnnouncement = activeAnnouncement;
    announcementFinishTimer = window.setTimeout(function () {
      announcementFinishTimer = null;
      if (
        activeAnnouncement !== finishingAnnouncement ||
        !announcementMinElapsed ||
        !announcementAudioFinished
      ) {
        return;
      }

      announcementPlaybackId += 1;
      stopAnnouncementAudio();
      if (finishingAnnouncement.announcementType !== "reminder") {
        recordAnnouncement(finishingAnnouncement, "completionFinishedAt");
        clearReadyReminderForOrder(finishingAnnouncement.orderId);
      }
      activeAnnouncement = null;
      announcementMinElapsed = false;
      announcementAudioFinished = true;
      hideAnnouncement();
      render();

      announcementGapTimer = window.setTimeout(function () {
        announcementGapTimer = null;
        showNextAnnouncement();
      }, ANNOUNCEMENT_QUEUE_GAP_MS);
    }, ANNOUNCEMENT_AUDIO_TAIL_MS);
  }

  function startAnnouncementAudio(order) {
    var playbackId = announcementPlaybackId + 1;

    announcementPlaybackId = playbackId;
    announcementAudioFinished = false;
    playAnnouncementAudio(order).then(function (status) {
      if (playbackId !== announcementPlaybackId || activeAnnouncement !== order) {
        return;
      }
      var key = readyCycleKey(order);
      order.audioFailed = status !== "ended";
      if (status === "ended") {
        delete pendingAudioAnnouncements[key];
        markAudioEnabled();
      } else if (status !== "cancelled") {
        if (!pendingAudioAnnouncements[key] || order.announcementType !== "reminder") {
          pendingAudioAnnouncements[key] = Object.assign({}, order);
        }
        if (order.announcementType === "reminder") {
          var history = announcementHistory[key];
          if (history) { delete history.reminderStartedAt; saveAnnouncementHistory(); }
        }
        showAudioEnableButton(order.categoryName + " " + order.number +
          (status === "blocked" ? "を読み上げられませんでした。ボタンを押して音声を開始してください。" :
            "を読み上げられませんでした。ボタンを押して再試行してください。"));
      }
      announcementAudioFinished = true;
      finishAnnouncementIfReady();
    });
  }

  function showNextAnnouncement() {
    var order;

    if (isEnablingAudio || announcementTimer || announcementGapTimer || activeAnnouncement) {
      reminderPrioritySyncPassed = false;
      return;
    }

    while (announcementQueue.length > 0) {
      // New completions take priority; preserve FIFO within each kind.
      var completionIndex = announcementQueue.findIndex(function (queuedOrder) {
        return queuedOrder.announcementType !== "reminder";
      });
      if (completionIndex < 0) {
        // Do not start lower-priority speech from a stale snapshot or while
        // completion events are still in flight. Check again before each reminder.
        if (!hasInitializedRemote || isPollingRemote) return;
        if (!reminderPrioritySyncPassed) {
          reminderPrioritySyncRequested = true;
          pollRemote();
          return;
        }
      }
      reminderPrioritySyncPassed = false;
      order = announcementQueue.splice(completionIndex < 0 ? 0 : completionIndex, 1)[0];
      if (order.announcementType === "reminder") {
        var latestOrder = currentReadyOrders[readyKey(order)];
        if (!latestOrder || readyCycleKey(latestOrder) !== readyCycleKey(order)) continue;
        recordAnnouncement(order, "reminderStartedAt");
      }
      activeAnnouncement = order;
      readyAnnouncement.dataset.announcementType = order.announcementType || "completion";
      readyAnnouncement.className =
        "ready-announcement " + activeAnnouncement.categoryClassName;
      readyAnnouncementCategory.textContent = activeAnnouncement.categoryName;
      readyAnnouncementNumber.textContent = String(activeAnnouncement.number);
      readyAnnouncement.hidden = false;
      readyAnnouncement.setAttribute("aria-label", activeAnnouncement.categoryName + " " + activeAnnouncement.number);
      if (usesPackedLayout || trialUi) {
        fitPackedOrderText(readyAnnouncement);
      }
      announcementMinElapsed = false;
      startAnnouncementAudio(activeAnnouncement);

      announcementTimer = window.setTimeout(function () {
        announcementTimer = null;
        announcementMinElapsed = true;
        finishAnnouncementIfReady();
      }, ANNOUNCEMENT_MIN_DISPLAY_MS);
      return;
    }
    reminderPrioritySyncPassed = false;
  }

  function synchronizeReadyOrders(readyOrders) {
    var previousAudioCount = Object.keys(pendingAudioAnnouncements).length;
    currentReadyOrders = {};
    readyOrders.forEach(function (order) {
      var key = readyKey(order);
      currentReadyOrders[key] = order;
    });
    Object.keys(pendingAudioAnnouncements).forEach(function (key) {
      var order = pendingAudioAnnouncements[key];
      var latest = currentReadyOrders[readyKey(order)];
      if (!latest || readyCycleKey(latest) !== key) delete pendingAudioAnnouncements[key];
    });
    refreshClearedAudioWarning(previousAudioCount);
    // A refreshed snapshot can also remove an order (e.g. after missing events).
    announcementQueue = announcementQueue.filter(function (order) {
      if (order.announcementType !== "reminder") return true;
      var latest = currentReadyOrders[readyKey(order)];
      return latest && readyCycleKey(latest) === readyCycleKey(order);
    });
    if (activeAnnouncement && activeAnnouncement.announcementType === "reminder") {
      var latest = currentReadyOrders[readyKey(activeAnnouncement)];
      if (!latest || readyCycleKey(latest) !== readyCycleKey(activeAnnouncement)) {
        cancelAnnouncementForOrder(activeAnnouncement.orderId);
      }
    }
  }

  function hasPendingAnnouncementForOrder(order) {
    var key = readyKey(order);

    if (activeAnnouncement && readyKey(activeAnnouncement) === key) {
      return true;
    }

    return announcementQueue.some(function (queuedOrder) {
      return readyKey(queuedOrder) === key;
    });
  }

  function clearReadyReminderForOrder(orderId) {
    Object.keys(readyReminderTimers).forEach(function (cycleKey) {
      var timer = readyReminderTimers[cycleKey];
      if (timer.orderId === orderId) {
        window.clearTimeout(timer.timerId);
        delete readyReminderTimers[cycleKey];
      }
    });
  }

  function scheduleReadyReminder(order, cycleKey, delayMs) {
    if (readyReminderTimers[cycleKey] || remindedReadyCycles[cycleKey]) {
      return;
    }

    readyReminderTimers[cycleKey] = {
      orderId: order.orderId,
      timerId: window.setTimeout(function () {
        var latestOrder = currentReadyOrders[readyKey(order)];

        delete readyReminderTimers[cycleKey];
        if (!latestOrder || readyCycleKey(latestOrder) !== cycleKey) {
          return;
        }

        if (hasPendingAnnouncementForOrder(latestOrder)) {
          scheduleReadyReminder(latestOrder, cycleKey, READY_REMINDER_RETRY_MS);
          return;
        }

        var history = announcementHistory[cycleKey] || {};
        var reminderAt = (history.completionFinishedAt || Date.parse(latestOrder.readyAt || latestOrder.updatedAt || "")) + READY_REMINDER_DELAY_MS;
        if (history.reminderStartedAt) return;
        if (reminderAt > Date.now()) {
          scheduleReadyReminder(latestOrder, cycleKey, reminderAt - Date.now());
          return;
        }

        remindedReadyCycles[cycleKey] = true;
        announcementQueue.push(
          Object.assign({}, latestOrder, {
            announcementType: "reminder",
            reminderCycleKey: cycleKey
          })
        );
        showNextAnnouncement();
        render();
      }, Math.max(0, delayMs))
    };
  }

  function synchronizeReadyReminders(readyOrders) {
    var currentCycleKeys = {};
    var now = Date.now();

    readyOrders.forEach(function (order) {
      var cycleKey = readyCycleKey(order);
      var readyTimestamp = Date.parse(order.readyAt || order.updatedAt || "");
      var history = announcementHistory[cycleKey] || {};

      currentCycleKeys[cycleKey] = true;
      if (history.reminderStartedAt) {
        remindedReadyCycles[cycleKey] = true;
      }
      if (!Number.isFinite(readyTimestamp)) {
        return;
      }

      scheduleReadyReminder(
        order,
        cycleKey,
        (history.completionFinishedAt || readyTimestamp) + READY_REMINDER_DELAY_MS - now
      );
    });

    Object.keys(readyReminderTimers).forEach(function (cycleKey) {
      if (!currentCycleKeys[cycleKey]) {
        window.clearTimeout(readyReminderTimers[cycleKey].timerId);
        delete readyReminderTimers[cycleKey];
      }
    });

    Object.keys(remindedReadyCycles).forEach(function (cycleKey) {
      if (!currentCycleKeys[cycleKey]) {
        delete remindedReadyCycles[cycleKey];
      }
    });
  }

  function cancelAnnouncementForOrder(orderId) {
    if (!orderId) {
      return;
    }
    var previousAudioCount = Object.keys(pendingAudioAnnouncements).length;
    Object.keys(pendingAudioAnnouncements).forEach(function (key) {
      if (pendingAudioAnnouncements[key].orderId === orderId) delete pendingAudioAnnouncements[key];
    });
    refreshClearedAudioWarning(previousAudioCount);
    clearReadyReminderForOrder(orderId);
    announcementQueue = announcementQueue.filter(function (order) {
      return order.orderId !== orderId;
    });
    if (activeAnnouncement && activeAnnouncement.orderId === orderId) {
      window.clearTimeout(announcementTimer);
      window.clearTimeout(announcementFinishTimer);
      announcementPlaybackId += 1;
      stopAnnouncementAudio();
      announcementTimer = null;
      announcementFinishTimer = null;
      activeAnnouncement = null;
      announcementMinElapsed = false;
      announcementAudioFinished = true;
      hideAnnouncement();
      announcementGapTimer = window.setTimeout(function () {
        announcementGapTimer = null;
        showNextAnnouncement();
      }, ANNOUNCEMENT_QUEUE_GAP_MS);
    }
  }

  function queueCompletionEvents(events) {
    var pendingEventIds = {};
    if (activeAnnouncement && activeAnnouncement.eventId != null) {
      pendingEventIds[activeAnnouncement.eventId] = true;
    }
    announcementQueue.forEach(function (order) {
      if (order.eventId != null) {
        pendingEventIds[order.eventId] = true;
      }
    });

    events.forEach(function (event) {
      if (
        (event.fromState === "preparing" || event.fromState === "picked_up") &&
        event.toState === "ready" &&
        !pendingEventIds[event.eventId]
      ) {
        announcementQueue.push({
          eventId: event.eventId,
          orderId: event.orderId,
          categoryId: event.categoryId,
          categoryName: event.categoryName,
          categoryClassName: event.categoryClassName,
          categoryColor: event.categoryColor,
          categoryContrast: event.categoryContrast,
          categorySoft: event.categorySoft,
          number: event.number,
          readyAt: event.occurredAt,
          readyOrder: event.eventId
        });
        pendingEventIds[event.eventId] = true;
      } else if (
        event.fromState === "ready" &&
        (event.toState === "preparing" || event.toState === "picked_up")
      ) {
        cancelAnnouncementForOrder(event.orderId);
      } else if (event.operation === "reset") {
        cancelAnnouncementForOrder(event.orderId);
      }
    });

    showNextAnnouncement();
    render();
  }

  function getPendingAnnouncementKeys() {
    var pendingKeys = {};

    if (activeAnnouncement && activeAnnouncement.announcementType !== "reminder") {
      pendingKeys[readyKey(activeAnnouncement)] = true;
    }

    announcementQueue.forEach(function (order) {
      if (order.announcementType !== "reminder") {
        pendingKeys[readyKey(order)] = true;
      }
    });

    return pendingKeys;
  }

  function render() {
    var state = stateApi.loadState();
    var preparingOrders = sortByOldestStatus(
      stateApi.getPreparingOrders(state),
      "preparedOrder",
      "preparedAt"
    );
    var readyOrders = sortByOldestStatus(
      stateApi.getReadyOrders(state),
      "readyOrder",
      "readyAt"
    );
    var pendingAnnouncementKeys;
    var visibleReadyOrders;

    synchronizeReadyOrders(readyOrders);
    synchronizeReadyReminders(readyOrders);
    // Trial lists reflect ready state, independent of audio/popup queue position.
    // Preserve the old behavior in the original screen for comparison.
    pendingAnnouncementKeys = trialUi ? {} : getPendingAnnouncementKeys();
    visibleReadyOrders = readyOrders.filter(function (order) {
      return !pendingAnnouncementKeys[readyKey(order)];
    });
    if (trialUi) {
      preparingOrders = trialUi.pageOrders(preparingList, document.getElementById("preparingHeading"), preparingOrders, "preparing");
      visibleReadyOrders = trialUi.pageOrders(readyList, document.getElementById("readyHeading"), visibleReadyOrders, "ready");
    }
    visiblePreparingCount = preparingOrders.length;
    visibleReadyCount = visibleReadyOrders.length;

    preparingList.innerHTML = "";
    readyList.innerHTML = "";

    if (preparingOrders.length === 0) {
      preparingList.appendChild(renderEmpty("準備中の商品はありません"));
    } else {
      preparingOrders.forEach(function (order) {
        preparingList.appendChild(renderOrderRow(order));
      });
    }

    if (visibleReadyOrders.length === 0) {
      readyList.appendChild(renderEmpty("完成した商品はありません"));
    } else {
      visibleReadyOrders.forEach(function (order) {
        readyList.appendChild(renderOrderRow(order));
      });
    }

    schedulePreparingListSizing();
    scheduleReadyListSizing();
  }

  function formatConnectionTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function setConnectionStatus(isConnected, errorMessage) {
    if (!serverConnectionPanel || !connectionStatus || !connectionMessage || !connectionUpdatedAt) {
      return;
    }

    connectionState = isConnected ? "connected" : "disconnected";
    serverConnectionPanel.classList.toggle("is-checking", false);
    serverConnectionPanel.classList.toggle("is-connected", isConnected);
    serverConnectionPanel.classList.toggle("is-disconnected", !isConnected);
    connectionStatus.textContent = isConnected ? "サーバー接続中" : "サーバー未接続";
    connectionMessage.textContent = isConnected
      ? "サーバーと同期しています"
      : "表示内容が古い可能性があります";
    connectionUpdatedAt.textContent = lastSuccessfulFetchAt
      ? "最終更新 " + formatConnectionTime(lastSuccessfulFetchAt)
      : "最終更新 取得できていません";
    serverConnectionPanel.title = isConnected ? "" : (errorMessage || "サーバーから応答がありません");
  }

  function markConnectionSuccessful() {
    lastSuccessfulFetchAt = Date.now();
    setConnectionStatus(true);
  }

  function withConnectionTimeout(operation) {
    return new Promise(function (resolve, reject) {
      var timeoutId = window.setTimeout(function () {
        reject(new Error("サーバーから一定時間応答がありません"));
      }, CONNECTION_TIMEOUT_MS);

      operation.then(
        function (result) {
          window.clearTimeout(timeoutId);
          resolve(result);
        },
        function (error) {
          window.clearTimeout(timeoutId);
          reject(error);
        }
      );
    });
  }

  function checkConnectionFreshness() {
    var lastResponseAt = lastSuccessfulFetchAt || connectionStartedAt;
    if (Date.now() - lastResponseAt >= CONNECTION_TIMEOUT_MS && connectionState !== "disconnected") {
      setConnectionStatus(false, "サーバーから一定時間応答がありません");
    }
  }

  function fetchPendingEvents() {
    return stateApi.getEvents(lastEventId || 0, 100).then(function (result) {
      markConnectionSuccessful();
      queueCompletionEvents(result.events || []);
      lastEventId = Number(result.nextEventId || lastEventId || 0);
      if (result.hasMore) {
        return fetchPendingEvents();
      }
      return result;
    });
  }

  function pollRemote() {
    if (isPollingRemote) {
      return;
    }
    isPollingRemote = true;
    var pollSucceeded = false;

    var operation;
    if (!hasInitializedRemote) {
      operation = stateApi.refreshState().then(function (state) {
        markConnectionSuccessful();
        lastEventId = Number(state.lastEventId || 0);
        hasInitializedRemote = true;
      });
    } else {
      operation = fetchPendingEvents().then(function () {
        return stateApi.refreshState().then(function (state) {
          markConnectionSuccessful();
          // A completion can be saved between /events and /state. Catch that
          // event up before granting permission to start a reminder.
          if (Number(state.lastEventId || 0) > Number(lastEventId || 0)) {
            return fetchPendingEvents();
          }
          return state;
        });
      });
    }

    withConnectionTimeout(operation)
      .then(function () {
        pollSucceeded = true;
        markConnectionSuccessful();
      })
      .catch(function (error) {
        setConnectionStatus(false, error.message || "接続エラー");
      })
      .finally(function () {
        isPollingRemote = false;
        if (reminderPrioritySyncRequested) {
          reminderPrioritySyncRequested = false;
          reminderPrioritySyncPassed = pollSucceeded &&
            !(activeAnnouncement && activeAnnouncement.announcementType !== "reminder") &&
            !announcementQueue.some(function (order) { return order.announcementType !== "reminder"; });
        }
        if (pollSucceeded) showNextAnnouncement();
      });
  }

  stateApi.subscribe(render);
  if (trialUi) trialUi.startPaging(render);
  window.setInterval(pollRemote, stateApi.pollingIntervalMs);
  window.setInterval(checkConnectionFreshness, 1000);
  window.addEventListener("resize", schedulePreparingListSizing);
  window.addEventListener("resize", scheduleReadyListSizing);
  window.addEventListener("orientationchange", schedulePreparingListSizing);
  window.addEventListener("orientationchange", scheduleReadyListSizing);

  if (typeof window.ResizeObserver === "function") {
    new window.ResizeObserver(schedulePreparingListSizing).observe(preparingList);
    new window.ResizeObserver(scheduleReadyListSizing).observe(readyList);
  }

  if (speechSupported) {
    audioEnableButton.addEventListener("click", enableCompletionAudio);
    showAudioEnableButton("音声案内を使うには、ボタンを押してください。");
  } else {
    audioEnableButton.hidden = true;
    setAudioStatus("このブラウザでは読み上げを利用できません。");
  }

  render();
  pollRemote();
})();
