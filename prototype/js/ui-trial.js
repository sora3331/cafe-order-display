(function () {
  "use strict";
  var mode = window.CAFE_OFFICIAL_UI === true ? "trial" : new URLSearchParams(window.location.search).get("ui");
  var root = document.querySelector("main");
  var enabled = mode === "trial";
  var pages = { preparing: 0, ready: 0 };
  if (mode === "original" && root.classList.contains("staff-screen")) {
    var original = document.createElement("link");
    original.rel = "stylesheet";
    original.href = "css/staff-capacity-original.css?v=20261016-1";
    document.head.appendChild(original);
  }
  if (enabled) root.classList.add("ui-trial");

  function capacity(list, kind) {
    var gap = 6;
    var width = Math.max(1, list.clientWidth - 8);
    var height = Math.max(1, list.clientHeight);
    var maximumColumns = kind === "preparing" ? 4 : 5;
    var minimumWidth = kind === "preparing" ? 88 : 110;
    var columns = Math.max(1, Math.min(maximumColumns, Math.floor((width + gap) / (minimumWidth + gap))));
    var rows = Math.max(kind === "preparing" ? 5 : 2, Math.floor((height + gap) / ((kind === "preparing" ? 76 : 104) + gap)));
    return { columns: columns, rows: rows, count: columns * rows, width: width, height: height, gap: gap };
  }

  function pageOrders(list, heading, orders, kind) {
    var plan = capacity(list, kind);
    var pageCount = Math.max(1, Math.ceil(orders.length / plan.count));
    pages[kind] %= pageCount;
    list.dataset.trialLayoutCount = Math.min(orders.length, plan.count);
    list.dataset.trialPages = pageCount;
    list.dataset.trialPage = pages[kind] + 1;
    heading.dataset.trialCaption = "全" + orders.length + "件" + (pageCount > 1 ? " · " + (pages[kind] + 1) + "/" + pageCount + "ページ（8秒で切替）" : "");
    return orders.slice(pages[kind] * plan.count, (pages[kind] + 1) * plan.count);
  }

  function fitText(container) {
    var context = document.createElement("canvas").getContext("2d");
    container.querySelectorAll(".product-label, .order-number, .ready-announcement-category, .ready-announcement-number").forEach(function (label) {
      if (label.querySelector("svg")) return;
      var value = label.textContent;
      var lines = [value];
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      var text = document.createElementNS(svg.namespaceURI, "text");
      label.setAttribute("aria-label", value);
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      text.setAttribute("font-size", "100");
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", "currentColor");
      lines.forEach(function (line, index) {
        var span = document.createElementNS(svg.namespaceURI, "tspan");
        span.setAttribute("x", "0");
        span.setAttribute("y", String(index * 88));
        span.textContent = line;
        text.appendChild(span);
      });
      svg.appendChild(text);
      label.replaceChildren(svg);
      var style = window.getComputedStyle(text);
      context.font = style.fontWeight + " 100px " + style.fontFamily;
      context.textAlign = "center";
      var left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      lines.forEach(function (line, index) {
        var bounds = context.measureText(line);
        left = Math.min(left, -bounds.actualBoundingBoxLeft);
        right = Math.max(right, bounds.actualBoundingBoxRight);
        top = Math.min(top, index * 88 - bounds.actualBoundingBoxAscent);
        bottom = Math.max(bottom, index * 88 + bounds.actualBoundingBoxDescent);
      });
      svg.setAttribute("viewBox", [left - 4, top - 4, Math.max(1, right - left + 8), Math.max(1, bottom - top + 8)].join(" "));
    });
  }

  function sizeList(list, kind, packed, minimumColumns) {
    var count = Number(list.dataset.trialLayoutCount || list.querySelectorAll(".order-row").length);
    if (!count || !list.clientHeight) return;
    var plan = capacity(list, kind);
    var columns, rows, side;
    if (!packed) {
      var best = null;
      for (var c = Math.min(kind === "preparing" ? 2 : 3, plan.columns); c <= plan.columns; c += 1) {
        var r = Math.max(2, Math.ceil(count / c));
        var s = Math.min((plan.width - plan.gap * (c - 1)) / c, (plan.height - plan.gap * (r - 1)) / r);
        if (!best || s > best.side) best = { columns: c, rows: r, side: s };
      }
      columns = best.columns; rows = best.rows; side = best.side;
      list.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, " + side + "px))";
      list.style.gridAutoFlow = "row";
    } else {
      columns = Math.min(plan.columns, Math.max(Math.min(minimumColumns || 2, plan.columns), Math.ceil(count / (kind === "preparing" ? 5 : 2))));
      rows = Math.max(kind === "preparing" ? 5 : 2, Math.ceil(count / columns));
      if (kind === "ready") columns = Math.min(columns, Math.max(Math.min(3, plan.columns), Math.ceil(count / rows)));
      side = (plan.height - plan.gap * (rows - 1)) / rows;
      list.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
      list.style.gridAutoFlow = "column";
    }
    list.style.gridTemplateRows = "repeat(" + rows + ", minmax(0, " + Math.max(1, side - 0.1) + "px))";
    list.style.gap = plan.gap + "px";
    list.style.setProperty(kind === "preparing" ? "--preparing-item-height" : "--completed-item-height", side + "px");
    fitText(list);
  }

  if (enabled) {
    var panel = document.getElementById("serverConnectionPanel") || document.getElementById("staffConnectionPanel");
    if (panel) {
      var warning = document.createElement("div");
      warning.className = "trial-connection-warning";
      warning.setAttribute("role", "alert");
      warning.hidden = true;
      document.body.appendChild(warning);
      function updateWarning() {
        warning.hidden = !panel.classList.contains("is-disconnected");
        var time = document.getElementById("connectionUpdatedAt") || document.getElementById("syncUpdatedAt");
        warning.textContent = "接続が切れています。表示は更新されていません。 " + (time ? time.textContent : "");
      }
      new MutationObserver(updateWarning).observe(panel, { attributes: true, childList: true, subtree: true, characterData: true });
      updateWarning();
    }
  }
  window.CafeUiTrial = {
    enabled: enabled,
    pageOrders: pageOrders,
    sizeList: sizeList,
    fitText: fitText,
    startPaging: function (render) {
      if (!enabled) return;
      window.setInterval(function () {
        var changed = false;
        ["preparing", "ready"].forEach(function (kind) {
          var list = document.getElementById(kind + "List");
          if (list && Number(list.dataset.trialPages) > 1) { pages[kind] += 1; changed = true; }
        });
        if (changed) render();
      }, 8000);
    }
  };
})();
