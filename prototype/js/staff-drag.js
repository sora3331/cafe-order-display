(function () {
  "use strict";

  var dragEnabled = document.currentScript.dataset.dragEnabled === "true";
  var trialEnabled = Boolean(window.CafeUiTrial && window.CafeUiTrial.enabled);
  var trialPickupTarget = null;
  var active = null;
  var lastTap = null;
  var blankTap = null;
  var bridge;
  var ghost = null;
  var hovered = null;
  var suppressClickUntil = 0;
  var holdDelay = 300;
  var touchSlop = 8;
  var scrollUntil = 0;
  var inertia = null;
  var allowed = { preparing: ["unused", "ready"], ready: ["preparing", "picked_up"] };
  if (dragEnabled && trialEnabled) allowed.picked_up = ["ready"];

  function isBlankTarget(element, root) {
    return element && root.contains(element) &&
      !element.closest("button, a, input, select, textarea, [role='button']") &&
      Boolean(element.closest(".category-board, .category-column, .state-section, .state-header, .order-card-list"));
  }

  function scrollParent(element) {
    for (var node = element.parentElement; node; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
    }
    return document.scrollingElement;
  }

  function stopInertia() {
    if (inertia) cancelAnimationFrame(inertia.frame);
    inertia = null;
  }

  function coast(finished) {
    var speed = Date.now() - finished.lastMoveAt < 80 ? finished.speed : 0;
    if (!finished.scroller || Math.abs(speed) < 0.08) { bridge.render(); return; }
    inertia = { frame: 0 };
    var previous = performance.now();
    var started = previous;
    function step(now) {
      if (!inertia) return;
      var dt = Math.min(32, now - previous);
      previous = now;
      speed *= Math.pow(0.92, dt / 16);
      var before = finished.scroller.scrollTop;
      finished.scroller.scrollTop += speed * dt;
      scrollUntil = Date.now() + 250;
      if (Math.abs(speed) < 0.04 || now - started > 650 || finished.scroller.scrollTop === before) {
        inertia = null;
        bridge.render();
      } else inertia.frame = requestAnimationFrame(step);
    }
    inertia.frame = requestAnimationFrame(step);
  }

  function positionDrag(x, y) {
    var halfGhostWidth = ghost.offsetWidth / 2;
    ghost.style.left = Math.max(halfGhostWidth + 8, Math.min(window.innerWidth - halfGhostWidth - 8, x)) + "px";
    ghost.style.top = Math.max(ghost.offsetHeight * 1.2 + 8, y) + "px";
    if (hovered) hovered.element.classList.remove("gesture-drop-hover");
    hovered = targetAt(x, y);
    if (hovered) hovered.element.classList.add("gesture-drop-hover");
  }

  function dropElement(section) {
    return trialEnabled && section.dataset.state === "unused"
      ? section.querySelector(".unused-action") || section : section;
  }

  function targetAt(x, y) {
    var element = document.elementFromPoint(x, y);
    if (!element) { return null; }
    var pickupTarget = trialPickupTarget || bridge.pickedUpTarget;
    if (pickupTarget.contains(element) && (active.source.status === "ready" || active.source.status === "picked_up")) {
      return { element: pickupTarget, status: active.source.status === "picked_up" ? "ready" : "picked_up" };
    }
    var section = element.closest(".state-section");
    var column = section && section.closest(".category-column");
    if (!column || !bridge.board.contains(column) ||
        (active.sources.length === 1 && column.dataset.category !== active.source.categoryId)) {
      return null;
    }
    return allowed[active.source.status].indexOf(section.dataset.state) >= 0
      ? { element: dropElement(section), status: section.dataset.state } : null;
  }

  function cleanUp() {
    var finished = active;
    active = null;
    if (finished) clearTimeout(finished.holdTimer);
    if (ghost) { ghost.remove(); ghost = null; }
    if (hovered) { hovered.element.classList.remove("gesture-drop-hover"); hovered = null; }
    if (trialPickupTarget) trialPickupTarget.hidden = true;
    document.body.classList.remove("trial-pickup-active");
    document.querySelectorAll(".gesture-drop-allowed, .gesture-drag-source").forEach(function (element) {
      element.classList.remove("gesture-drop-allowed", "gesture-drag-source");
    });
    if (finished && finished.root.hasPointerCapture(finished.pointerId)) {
      finished.root.releasePointerCapture(finished.pointerId);
    }
    return finished;
  }

  function cancel() {
    blankTap = null;
    if (!active) { return; }
    suppressClickUntil = Date.now() + 500;
    lastTap = null;
    var finished = cleanUp();
    if (finished.dragging) bridge.render();
  }

  function beginDrag() {
    clearTimeout(active.holdTimer);
    active.dragging = true;
    lastTap = null;
    bridge.beginDrag(active.sources);
    active.root.querySelectorAll(".order-card").forEach(function (button) {
      if (active.sources.some(function (source) { return source.orderId === button.dataset.orderId; })) {
        button.classList.add("gesture-drag-source", "selected-order");
        button.setAttribute("aria-pressed", "true");
      }
    });
    ghost = document.createElement("div");
    ghost.className = "gesture-drag-ghost";
    ghost.textContent = active.sources.length > 1
      ? ({ ready: "完成 ", preparing: "準備中 ", picked_up: "受け取り済み " }[active.source.status]) + active.sources.length + "件"
      : active.source.categoryName + " " + active.source.number;
    ghost.setAttribute("aria-hidden", "true");
    document.body.appendChild(ghost);
    bridge.board.querySelectorAll(".state-section").forEach(function (section) {
      if (active.sources.length === 1 && section.closest(".category-column").dataset.category !== active.source.categoryId) return;
      if (allowed[active.source.status].indexOf(section.dataset.state) >= 0) {
        dropElement(section).classList.add("gesture-drop-allowed");
      }
    });
    if (active.source.status === "ready" || active.source.status === "picked_up") {
      if (trialPickupTarget) {
        var restoring = active.source.status === "picked_up";
        trialPickupTarget.classList.toggle("trial-restore-drop", restoring);
        trialPickupTarget.querySelector("strong").textContent = restoring ? "完成に戻す" : "受け取り済みにする";
        trialPickupTarget.hidden = false;
        trialPickupTarget.classList.add("gesture-drop-allowed");
        document.body.classList.add("trial-pickup-active");
      } else {
        bridge.pickedUpTarget.classList.add("gesture-drop-allowed");
      }
    }
    positionDrag(active.x, active.y);
  }

  function attach(api) {
    bridge = api;
    var gestureRoots = [bridge.board];
    if (trialEnabled) {
      gestureRoots.push(bridge.pickedUpBoard);
      if (dragEnabled) bridge.pickedUpBoard.classList.add("gesture-history-board");
    }
    if (dragEnabled) {
      bridge.pickedUpTarget.title = trialEnabled ? "受け取り済みの番号一覧を開きます" : "完成番号をドラッグすると受け取り済みにします";
      if (trialEnabled) {
        trialPickupTarget = document.createElement("div");
        trialPickupTarget.className = "trial-pickup-drop";
        trialPickupTarget.hidden = true;
        var title = document.createElement("strong");
        title.textContent = "受け取り済みにする";
        var hint = document.createElement("small");
        hint.textContent = "ここにラベルをドロップ";
        trialPickupTarget.append(title, hint);
        document.body.appendChild(trialPickupTarget);
      }
    }

    document.addEventListener("click", function (event) {
      // Pointer gestures own their action; ignore the following synthetic click.
      if (event.detail !== 0 && Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);

    document.addEventListener("pointerdown", function (event) {
      blankTap = null;
      suppressClickUntil = 0;
      var wasScrolling = Boolean(inertia) || Date.now() < scrollUntil;
      stopInertia();
      if (wasScrolling) scrollUntil = Date.now() + 250;
      if (!event.target.closest("#categoryBoard .order-card, #pickedUpBoard .order-card")) { lastTap = null; }
      if (active && event.pointerId !== active.pointerId) { cancel(); }
    }, true);
    document.addEventListener("pointermove", function (event) {
      if (blankTap && event.pointerId === blankTap.pointerId &&
          Math.hypot(event.clientX - blankTap.x, event.clientY - blankTap.y) >= touchSlop) blankTap = null;
    }, true);
    document.addEventListener("scroll", function (event) {
      if (event.target.closest && event.target.closest(".staff-screen")) {
        blankTap = null;
        scrollUntil = Date.now() + 250;
      }
    }, true);
    document.addEventListener("pointercancel", function () { blankTap = null; }, true);
    document.addEventListener("pointerup", function (event) {
      if (!blankTap || blankTap.pointerId !== event.pointerId) return;
      var tap = blankTap;
      blankTap = null;
      var hit = document.elementFromPoint(event.clientX, event.clientY);
      if (!bridge.isBusy() && !active && Date.now() >= scrollUntil && Date.now() - tap.at < 450 &&
          Math.hypot(event.clientX - tap.x, event.clientY - tap.y) < touchSlop &&
          (!tap.scroller || tap.scroller.scrollTop === tap.scrollTop) && isBlankTarget(hit, tap.root)) {
        event.preventDefault();
        suppressClickUntil = Date.now() + 500;
        lastTap = null;
        bridge.clearSelection();
      }
    }, true);

    gestureRoots.forEach(function (root) {
    root.addEventListener("pointerdown", function (event) {
      if (!event.isPrimary || event.button !== 0 || bridge.isBusy() || active) { return; }
      var button = event.target.closest(".order-card");
      if (!button && trialEnabled && bridge.hasSelection() && Date.now() >= scrollUntil && isBlankTarget(event.target, root)) {
        var scroller = scrollParent(event.target);
        blankTap = { root: root, pointerId: event.pointerId, x: event.clientX, y: event.clientY, at: Date.now(), scroller: scroller, scrollTop: scroller && scroller.scrollTop };
        return;
      }
      if (!button || button.disabled || !allowed[button.dataset.status]) { return; }
      event.preventDefault();
      active = {
        root: root, pointerId: event.pointerId, button: button, x: event.clientX, y: event.clientY,
        startedAt: Date.now(), dragging: false,
        touch: dragEnabled && event.pointerType === "touch", scrolling: false,
        scroller: scrollParent(button), lastY: event.clientY, lastMoveAt: Date.now(), speed: 0,
        source: {
          categoryId: button.dataset.categoryId,
          categoryName: button.closest(".category-column").querySelector(".category-title").textContent,
          status: button.dataset.status, number: Number(button.dataset.number),
          orderId: button.dataset.orderId, revision: Number(button.dataset.revision)
        }
      };
      active.sources = dragEnabled ? bridge.getDragSources(active.source) : [active.source];
      // A different state cannot join the selection, but its labels must still scroll.
      if (!active.sources.length && !active.touch) { active = null; return; }
      root.setPointerCapture(event.pointerId);
      if (active.touch) {
        var pending = active;
        active.holdTimer = setTimeout(function () {
          if (active === pending && active.sources.length && !active.scrolling && !bridge.isBusy()) beginDrag();
        }, holdDelay);
      }
    });

    root.addEventListener("pointermove", function (event) {
      if (!active || event.pointerId !== active.pointerId) { return; }
      if (active.touch && !active.dragging) {
        if (!active.scrolling && Math.hypot(event.clientX - active.x, event.clientY - active.y) < touchSlop) return;
        clearTimeout(active.holdTimer);
        active.scrolling = true;
        var now = Date.now();
        var delta = active.lastY - event.clientY;
        active.speed = Math.max(-2, Math.min(2, delta / Math.max(8, now - active.lastMoveAt)));
        active.lastY = event.clientY;
        active.lastMoveAt = now;
        if (active.scroller) active.scroller.scrollTop += delta;
        scrollUntil = now + 250;
        event.preventDefault();
        return;
      }
      if (!active.dragging && Math.hypot(event.clientX - active.x, event.clientY - active.y) >= 12) {
        // Normal mode keeps scrolling available; a swipe is not a tap or a move.
        if (!dragEnabled) { cancel(); return; }
        beginDrag();
      }
      if (!active.dragging) { return; }
      positionDrag(event.clientX, event.clientY);
    });

    root.addEventListener("pointerup", function (event) {
      if (!active || event.pointerId !== active.pointerId) { return; }
      event.preventDefault();
      suppressClickUntil = Date.now() + 500;
      var target = active.dragging ? targetAt(event.clientX, event.clientY) : null;
      var finished = cleanUp();
      var source = finished.source;
      if (finished.scrolling) { lastTap = null; coast(finished); return; }
      if (finished.dragging) {
        if (target) { bridge.move(finished.sources, target.status); }
        else { bridge.render(); }
        return;
      }
      if (dragEnabled || trialEnabled || bridge.isMultiSelectMode()) {
        // Drag mode uses taps only for selection, including rapid repeated taps.
        bridge.select(source.categoryId, source.status, source.number);
        return;
      }
      var key = [source.categoryId, source.status, source.number, source.orderId, source.revision].join(":");
      if (lastTap && lastTap.key === key && Date.now() - lastTap.at <= 350 &&
          Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 24) {
        lastTap = null;
        bridge.move(source, source.status === "ready" ? "preparing" : "unused");
      } else {
        lastTap = Date.now() - finished.startedAt < 500
          ? { key: key, at: Date.now(), x: event.clientX, y: event.clientY } : null;
        bridge.select(source.categoryId, source.status, source.number);
      }
    });

    root.addEventListener("pointercancel", cancel);
    root.addEventListener("lostpointercapture", cancel);
    root.addEventListener("contextmenu", function (event) {
      if (event.target.closest(".order-card")) { event.preventDefault(); }
    });
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { stopInertia(); cancel(); lastTap = null; }
    });
    window.addEventListener("blur", function () { stopInertia(); cancel(); });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { stopInertia(); cancel(); }
    });
  }

  window.CafeStaffGestures = {
    attach: attach,
    isActive: function () { return Boolean(active || inertia || blankTap); }
  };
})();
