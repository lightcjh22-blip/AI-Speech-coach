/**
 * Step cards for #profile-form. Fields stay inside the form; steps only hide or show them.
 * Focus after a step change is shared with the opening sequence.
 */
(() => {
  const form = document.getElementById("profile-form");
  if (!form) return;

  const steps = Array.from(form.querySelectorAll("[data-onboarding-step]"));
  if (!steps.length) return;

  const backBtn = document.getElementById("onboarding-back");
  const nextBtn = document.getElementById("onboarding-next");
  const submitBtn = form.querySelector('button[type="submit"]');
  const countEl = document.getElementById("onboarding-step-count");
  const liveEl = document.getElementById("onboarding-step-live");
  const dots = Array.from(form.querySelectorAll("[data-step-dot]"));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let index = 0;
  let animating = false;

  form.setAttribute("novalidate", "");
  form.classList.add("is-stepped");

  function firstFocusable(step) {
    const nodes = step.querySelectorAll(
      'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])'
    );
    for (const node of nodes) {
      if (node.closest("[hidden]")) continue;
      if (node.offsetParent === null && node !== document.activeElement) {
        const style = window.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") continue;
      }
      return node;
    }
    return step.querySelector(".onboarding-step__title");
  }

  function focusCurrentStep() {
    const step = steps[index] || steps[0];
    if (!step) return;
    const target = firstFocusable(step);
    if (target && typeof target.focus === "function") {
      target.focus({ preventScroll: false });
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
  }

  window.SpeechOnboarding = {
    focusCurrentStep,
    currentIndex: () => index,
  };

  function setError(field, message) {
    const host = field.closest(".field, .field--situation, label") || field.parentElement;
    let err = host.querySelector(":scope > .onboarding-step__error");
    if (!err) {
      err = document.createElement("p");
      err.className = "onboarding-step__error";
      err.setAttribute("role", "alert");
      host.appendChild(err);
    }
    if (message) {
      err.textContent = message;
      err.hidden = false;
      field.setAttribute("aria-invalid", "true");
    } else {
      err.textContent = "";
      err.hidden = true;
      field.removeAttribute("aria-invalid");
    }
  }

  function clearStepErrors(step) {
    step.querySelectorAll(".onboarding-step__error").forEach((el) => {
      el.textContent = "";
      el.hidden = true;
    });
    step.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  }

  function validateStep(stepIndex) {
    const step = steps[stepIndex];
    clearStepErrors(step);

    if (stepIndex === 0) {
      const situation = form.querySelector('input[name="situation"]:checked');
      if (!situation) {
        const first = form.querySelector('input[name="situation"]');
        setError(first, "상황을 선택해 주세요.");
        first.focus();
        return false;
      }
      return true;
    }

    if (stepIndex === 1) {
      const age = document.getElementById("age");
      const raw = (age.value || "").trim();
      const num = Number(raw);
      if (!raw) {
        setError(age, "나이를 입력해 주세요.");
        age.focus();
        return false;
      }
      if (!Number.isFinite(num) || num < 16 || num > 80) {
        setError(age, "나이는 16부터 80 사이로 입력해 주세요.");
        age.focus();
        return false;
      }
      return true;
    }

    if (stepIndex === 2) {
      const job = document.getElementById("job");
      const title = (job.value || "").trim();
      if (!title) {
        setError(job, "희망 직무를 입력해 주세요.");
        job.focus();
        return false;
      }
      return true;
    }

    return true;
  }

  function syncChrome() {
    const last = index === steps.length - 1;
    if (backBtn) backBtn.hidden = index === 0;
    if (nextBtn) nextBtn.hidden = last;
    if (submitBtn) submitBtn.hidden = !last;
    if (countEl) countEl.textContent = index + 1 + "/" + steps.length;
    if (liveEl) {
      const title = steps[index].querySelector(".onboarding-step__title");
      liveEl.textContent = index + 1 + "/" + steps.length + (title ? " " + title.textContent : "");
    }
    dots.forEach((dot, i) => {
      if (i === index) dot.setAttribute("aria-current", "step");
      else dot.removeAttribute("aria-current");
      dot.classList.toggle("is-active", i === index);
      dot.classList.toggle("is-done", i < index);
    });
  }

  function showInstant(next) {
    steps.forEach((step, i) => {
      step.hidden = i !== next;
      step.classList.remove(
        "is-enter-from-right",
        "is-enter-from-left",
        "is-enter-active",
        "is-leave-to-left",
        "is-leave-to-right",
        "is-leave-active",
        "is-animating"
      );
    });
    index = next;
    syncChrome();
    focusCurrentStep();
  }

  function goTo(next, direction) {
    if (next < 0 || next >= steps.length || next === index || animating) return;
    if (reduceMotion) {
      showInstant(next);
      return;
    }

    const current = steps[index];
    const incoming = steps[next];
    animating = true;
    incoming.hidden = false;
    current.classList.add("is-animating");
    incoming.classList.add("is-animating");
    incoming.classList.add(direction > 0 ? "is-enter-from-right" : "is-enter-from-left");

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        current.classList.add(direction > 0 ? "is-leave-to-left" : "is-leave-to-right");
        current.classList.add("is-leave-active");
        incoming.classList.add("is-enter-active");
      });
    });

    window.setTimeout(() => {
      current.hidden = true;
      current.classList.remove(
        "is-animating",
        "is-leave-to-left",
        "is-leave-to-right",
        "is-leave-active"
      );
      incoming.classList.remove(
        "is-animating",
        "is-enter-from-right",
        "is-enter-from-left",
        "is-enter-active"
      );
      index = next;
      animating = false;
      syncChrome();
      focusCurrentStep();
    }, 250);
  }

  function goNext() {
    if (animating) return;
    if (!validateStep(index)) return;
    if (index >= steps.length - 1) {
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else submitBtn && submitBtn.click();
      return;
    }
    goTo(index + 1, 1);
  }

  function goBack() {
    if (animating || index === 0) return;
    goTo(index - 1, -1);
  }

  steps.forEach((step, i) => {
    step.hidden = i !== 0;
  });
  syncChrome();

  if (nextBtn) nextBtn.addEventListener("click", goNext);
  if (backBtn) backBtn.addEventListener("click", goBack);

  if (submitBtn) {
    submitBtn.addEventListener("click", (event) => {
      if (index !== steps.length - 1) {
        event.preventDefault();
        goNext();
        return;
      }
      if (!validateStep(index)) event.preventDefault();
    });
  }

  form.addEventListener("submit", (event) => {
    if (index !== steps.length - 1) {
      event.preventDefault();
      event.stopPropagation();
      goNext();
      return;
    }
    const invalidStep = steps.findIndex((_, i) => !validateStep(i));
    if (invalidStep !== -1) {
      event.preventDefault();
      event.stopPropagation();
      showInstant(invalidStep);
    }
  }, true);

  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const target = event.target;
    if (!target) return;
    if (target.tagName === "TEXTAREA") return;
    if (target.tagName === "BUTTON" && target.type === "button") return;
    event.preventDefault();
    if (index === steps.length - 1) {
      if (!validateStep(index)) return;
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else submitBtn && submitBtn.click();
    } else {
      goNext();
    }
  });

  form.addEventListener("input", (event) => {
    const field = event.target;
    if (!field || !field.id) return;
    if (field.id === "age" || field.id === "job") setError(field, "");
  });

  function syncKeyboardInset() {
    const vv = window.visualViewport;
    if (!vv) return;
    const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty("--kb-inset", inset + "px");
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncKeyboardInset);
    window.visualViewport.addEventListener("scroll", syncKeyboardInset);
    syncKeyboardInset();
  }

  form.addEventListener("focusin", (event) => {
    const el = event.target;
    if (!el || typeof el.scrollIntoView !== "function") return;
    window.setTimeout(() => {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    }, 50);
  });
})();
