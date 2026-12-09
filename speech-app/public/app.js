/**
 * Speech coach client — situation → mode → record → take-isolated feedback.
 * Asset version query on script/css busts caches (spec §6).
 */

(() => {
  const onboarding = document.getElementById("onboarding");
  const chat = document.getElementById("chat");
  const profileForm = document.getElementById("profile-form");
  const interviewModeWrap = document.getElementById("interview-mode-wrap");
  const profileSummary = document.getElementById("profile-summary");
  const axesSummary = document.getElementById("axes-summary");
  const messagesEl = document.getElementById("messages");
  const btnRecord = document.getElementById("btn-record");
  const btnRecordLabel = document.getElementById("btn-record-label");
  const btnSend = document.getElementById("btn-send");
  const btnReset = document.getElementById("btn-reset");
  const fileInput = document.getElementById("file-input");
  const recStatus = document.getElementById("rec-status");
  const modeBadge = document.getElementById("mode-badge");
  const axisList = document.getElementById("axis-list");
  const radarSvg = document.getElementById("radar-svg");

  const USER_KEY = "speechCoachUserId";
  const AXIS_ORDER = ["rate", "clarity", "strength", "fluency", "impression"];
  const fetchOpts = { credentials: "include" };

  let profile = null;
  let userId = localStorage.getItem(USER_KEY) || "";
  /** @type {object|null} */
  let currentScript = null;
  let pendingBlob = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let chunks = [];
  let recording = false;
  let sending = false;
  let draftBubble = null;
  /** takeId → audio URLs for isolated playback */
  const takeAudio = new Map();

  function setStatus(text, isRecording = false) {
    recStatus.textContent = text;
    recStatus.classList.toggle("is-recording", isRecording);
  }

  function setModeBadge(providers) {
    if (!modeBadge) return;
    if (!providers) {
      modeBadge.hidden = true;
      return;
    }
    const stt = providers.stt || "?";
    const label =
      providers.mode === "live"
        ? `LIVE · ${stt}+GPT`
        : providers.mode === "partial"
          ? `부분 LIVE · ${stt}`
          : "모의 모드";
    modeBadge.textContent = label;
    modeBadge.dataset.mode = providers.mode;
    modeBadge.hidden = false;
    const keys = providers.keys || {
      elevenlabs: providers.hasElevenLabs,
      openai: providers.hasApiKey,
      etri: providers.hasEtri,
    };
    modeBadge.title = [
      keys.elevenlabs ? "ElevenLabs 키 있음" : "ElevenLabs 없음",
      keys.openai ? "OpenAI 키 있음" : "OpenAI 없음 → 코칭 폴백",
      keys.etri ? "ETRI 키 있음" : "ETRI 보류",
      providers.formants === "deferred_without_praat"
        ? "Praat 미연결"
        : `formants=${providers.formants || "?"}`,
    ].join(" · ");
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function appendMessage(role, htmlInner, label, takeId) {
    const wrap = document.createElement("article");
    wrap.className = `msg msg--${role}`;
    if (takeId) wrap.dataset.takeId = takeId;

    if (label) {
      const lab = document.createElement("p");
      lab.className = "msg__label";
      lab.textContent = label;
      wrap.appendChild(lab);
    }

    const body = document.createElement("div");
    body.className = "msg__body";
    body.innerHTML = htmlInner;
    wrap.appendChild(body);

    messagesEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
  }

  function updateSituationUi() {
    const sit = profileForm.querySelector('input[name="situation"]:checked')?.value;
    interviewModeWrap.hidden = sit === "현장";
  }

  profileForm.querySelectorAll('input[name="situation"]').forEach((el) => {
    el.addEventListener("change", updateSituationUi);
  });
  updateSituationUi();

  function renderAxes(axes) {
    if (!axes) return;
    axesSummary.textContent = axes.label || `${axes.unlockedCount || 0}/5축 열림 · ${axes.percent || 0}%`;
    axisList.innerHTML = "";
    for (const id of AXIS_ORDER) {
      const a = axes.axes?.[id];
      if (!a) continue;
      const li = document.createElement("li");
      li.className = "axis-item" + (a.unlocked ? " is-open" : "");
      li.innerHTML = `<button type="button" class="axis-item__btn" data-axis="${id}">
        <span class="axis-item__name">${escapeHtml(a.label)}</span>
        <span class="axis-item__state">${a.unlocked ? "열림" : "잠김"}</span>
        ${a.badge ? `<span class="axis-item__badge">${escapeHtml(a.badge)}</span>` : ""}
      </button>`;
      axisList.appendChild(li);
    }
    drawRadar(axes);
    if (axes.newlyUnlocked?.length) {
      appendMessage(
        "ai",
        `<p>새 축이 열렸습니다: ${axes.newlyUnlocked
          .map((id) => escapeHtml(axes.axes[id]?.label || id))
          .join(", ")}</p>`,
        "프로필 · 축 해금"
      );
      fetch("/api/axes/ack", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      }).catch(() => {});
    }
  }

  function drawRadar(axes) {
    if (!radarSvg) return;
    const cx = 60;
    const cy = 60;
    const r = 42;
    const n = AXIS_ORDER.length;
    const pts = AXIS_ORDER.map((id, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const unlocked = axes.axes?.[id]?.unlocked;
      const rr = unlocked ? r : r * 0.25;
      return [cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)];
    });
    const grid = AXIS_ORDER.map((_, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return `M ${cx} ${cy} L ${cx + r * Math.cos(ang)} ${cy + r * Math.sin(ang)}`;
    }).join(" ");
    const poly = pts.map((p) => p.join(",")).join(" ");
    radarSvg.innerHTML = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(180,220,200,0.2)" />
      <circle cx="${cx}" cy="${cy}" r="${r * 0.6}" fill="none" stroke="rgba(180,220,200,0.12)" />
      <path d="${grid}" stroke="rgba(180,220,200,0.15)" fill="none" />
      <polygon points="${poly}" fill="rgba(232,197,71,0.25)" stroke="#e8c547" stroke-width="1.5" />
    `;
  }

  function scriptPromptHtml(script, prompt) {
    const p = prompt || {};
    const speaking = p.speaking || script?.answer || "";
    const hypo = script?.hypothetical
      ? `<p class="msg__note">가정형/예시 답변입니다. 없는 경력을 사실처럼 말하지 마세요.</p>`
      : "";
    const jobNoteText =
      p.jobNote ||
      (script?.jobTitle
        ? script?.commonPractice
          ? `공통 연습 · 희망 직무 「${script.jobTitle}」`
          : `희망 직무 「${script.jobTitle}」`
        : "");
    const jobNote = jobNoteText
      ? `<p class="msg__note">${escapeHtml(jobNoteText)}</p>`
      : "";
    const sourceNote =
      script?.searchSource?.status === "hit" && script?.corpus === "aihub:71592"
        ? `<p class="msg__note">사례 ${escapeHtml(script.searchSource.caseId || "")} · ${escapeHtml(
            script.generationSource || "aihub"
          )}</p>`
        : script?.searchSource?.status === "miss"
          ? `<p class="msg__note">검색 miss · ${escapeHtml(
              script.generationSource || script.searchSource.reason || "fallback"
            )}</p>`
          : "";
    const refBtn = speaking
      ? `<button type="button" class="btn btn--ghost btn--tiny" data-action="tts" data-text="${escapeHtml(
          speaking
        )}">참고 발화 듣기</button>`
      : `<span class="msg__note">참고 발화 준비 중</span>`;
    return `
      <p><strong>${escapeHtml(p.title || "")}</strong></p>
      ${jobNote}
      <p>${escapeHtml(p.body || script?.question || "")}</p>
      ${
        speaking
          ? `<p class="msg__script">읽을 내용 「${escapeHtml(speaking)}」</p>`
          : `<p class="msg__note">자기 말로 답해 주세요. 예시 대본 일치율은 적용하지 않습니다.</p>`
      }
      ${sourceNote}
      <p class="msg__actions">${refBtn}
        <button type="button" class="btn btn--ghost btn--tiny" data-action="next-script">다음 대본</button>
      </p>
      ${hypo}`;
  }

  function syncJobHiddenFields() {
    const jobInput = document.getElementById("job");
    const jobIdHidden = document.getElementById("job-id");
    const hintHidden = document.getElementById("occupation-hint");
    if (jobIdHidden) jobIdHidden.value = "custom";
    const hint = profileForm.querySelector('input[name="corpusHint"]:checked');
    if (hintHidden) hintHidden.value = hint && hint.value !== "" ? hint.value : "";
    // Suggestion chips only fill the free-text field — never replace identity with corpus code
    return jobInput?.value.trim() || "";
  }

  async function loadOccupations() {
    const host = document.getElementById("job-options");
    const hintHost = document.getElementById("corpus-hint-options");
    let product = [];
    let corpusHints = [];
    try {
      const res = await fetch("/api/occupations", fetchOpts);
      if (res.ok) {
        const data = await res.json();
        product = data.productHopeJobs || data.occupations || [];
        corpusHints = data.corpusSearchHints || [];
      }
    } catch {
      /* offline seed */
    }
    if (!product.length) {
      product = [
        { id: "product:고객응대", label: "고객응대" },
        { id: "product:서비스", label: "서비스" },
        { id: "product:연구직", label: "연구직" },
        { id: "product:서비스직", label: "서비스직" },
        { id: "product:기획", label: "기획" },
      ];
    }
    if (host) {
      host.innerHTML = product
        .map(
          (o) => `<button type="button" class="chip chip--suggest" data-job-suggest="${escapeHtml(
            o.label
          )}"><span>${escapeHtml(o.label)}</span></button>`
        )
        .join("");
      host.querySelectorAll("[data-job-suggest]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const jobInput = document.getElementById("job");
          if (jobInput) jobInput.value = btn.getAttribute("data-job-suggest") || "";
          syncJobHiddenFields();
        });
      });
    }
    if (hintHost) {
      hintHost.innerHTML =
        `<label class="chip"><input type="radio" name="corpusHint" value="" checked /><span>힌트 없음</span></label>` +
        corpusHints
          .map(
            (o) => `<label class="chip">
          <input type="radio" name="corpusHint" value="${escapeHtml(o.id)}" />
          <span>${escapeHtml(o.label)}</span>
        </label>`
          )
          .join("");
      hintHost.querySelectorAll('input[name="corpusHint"]').forEach((el) => {
        el.addEventListener("change", syncJobHiddenFields);
      });
    }
    syncJobHiddenFields();
  }

  async function startChat() {
    onboarding.hidden = true;
    chat.hidden = false;
    messagesEl.innerHTML = "";
    clearPending();
    setStatus("세션 준비 중…");

    const modeLabel =
      profile.situation === "현장"
        ? "현장"
        : profile.practiceMode === "free"
          ? "면접·내 말로"
          : "면접·예시 읽기";
    profileSummary.textContent = `${profile.age}세 · ${profile.jobTitle || profile.job} · ${modeLabel}`;

    try {
      const res = await fetch("/api/session/start", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          age: profile.age,
          job: profile.jobTitle || profile.job,
          jobId: profile.jobId,
          jobTitle: profile.jobTitle || profile.job,
          jobDuties: profile.jobDuties || "",
          occupationHint: profile.occupationHint || "",
          situation: profile.situation,
          practiceMode: profile.practiceMode,
          goal: profile.goal,
          experience: profile.experience || "",
          genderGroup: profile.genderGroup || null,
          accessCode: profile.accessCode || "",
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const detail = errBody.code || errBody.error || res.status;
        throw new Error(`session ${res.status}: ${detail}`);
      }
      const data = await res.json();
      userId = data.userId;
      localStorage.setItem(USER_KEY, userId);
      currentScript = data.script;
      setModeBadge(data.providers);
      renderAxes(data.axes);
      await loadHistoryIntoChat();

      appendMessage(
        "ai",
        scriptPromptHtml(data.script, data.prompt),
        "AI 코치 · 연습",
        null
      );
      setStatus("");
    } catch (err) {
      console.warn(err);
      const msg = String(err?.message || err);
      const isConfig = /SESSION_SECRET|misconfigured|503/.test(msg);
      setStatus(
        isConfig
          ? "서버 설정 오류입니다. 관리자에게 알려 주세요."
          : "서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요."
      );
      appendMessage(
        "ai",
        isConfig
          ? `<p>세션 서버 설정이 필요합니다. 새로고침 후에도 계속되면 관리자에게 알려 주세요.</p>`
          : `<p>백엔드에 연결하지 못했습니다. 새로고침 후에도 계속되면 관리자에게 알려 주세요.</p>`,
        "시스템"
      );
    }
  }

  function resetToOnboarding() {
    stopRecording(true);
    clearPending();
    chat.hidden = true;
    onboarding.hidden = false;
    setStatus("");
    fetch("/api/session/reset", { ...fetchOpts, method: "POST" }).catch(() => {});
    localStorage.removeItem(USER_KEY);
    userId = "";
  }

  function pickMimeType() {
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
    ];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  }

  function setPendingBlob(blob, sourceLabel) {
    pendingBlob = blob;
    btnSend.disabled = !blob || sending;
    setStatus(blob ? `${sourceLabel} 준비됨 · 보내기를 누르세요` : "");
  }

  function clearPending() {
    pendingBlob = null;
    btnSend.disabled = true;
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("이 브라우저는 녹음을 지원하지 않습니다. 파일 업로드를 이용해 주세요.");
      return;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      console.warn(err);
      setStatus("마이크 권한이 필요합니다. 허용하거나 파일 업로드를 사용하세요.");
      return;
    }
    chunks = [];
    const mime = pickMimeType();
    try {
      mediaRecorder = mime
        ? new MediaRecorder(mediaStream, { mimeType: mime })
        : new MediaRecorder(mediaStream);
    } catch (err) {
      console.warn(err);
      setStatus("MediaRecorder를 시작할 수 없습니다.");
      stopStream();
      return;
    }
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const type = mediaRecorder?.mimeType || mime || "audio/webm";
      const blob = new Blob(chunks, { type });
      chunks = [];
      stopStream();
      if (blob.size > 0) {
        setPendingBlob(blob, "녹음");
        previewUserRecording(blob, false);
      } else setStatus("녹음 데이터가 비어 있습니다.");
    };
    mediaRecorder.start();
    recording = true;
    btnRecord.setAttribute("aria-pressed", "true");
    btnRecordLabel.textContent = "중지";
    setStatus("녹음 중… 다시 누르면 멈춥니다", true);
  }

  function stopStream() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
  }

  function stopRecording(discard = false) {
    if (!recording || !mediaRecorder) {
      recording = false;
      btnRecord.setAttribute("aria-pressed", "false");
      btnRecordLabel.textContent = "녹음";
      return;
    }
    if (discard) {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onstop = () => stopStream();
      try {
        if (mediaRecorder.state !== "inactive") mediaRecorder.stop();
      } catch (_) {
        stopStream();
      }
    } else if (mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    recording = false;
    btnRecord.setAttribute("aria-pressed", "false");
    btnRecordLabel.textContent = "녹음";
  }

  function previewUserRecording(blob, fromFile) {
    if (draftBubble) draftBubble.remove();
    const url = URL.createObjectURL(blob);
    draftBubble = appendMessage(
      "user",
      `<p>${fromFile ? "선택한 음성 파일" : "방금 녹음한 음성"} (미리보기)</p>
       <audio controls preload="metadata" src="${url}"></audio>`,
      "나"
    );
  }

  function renderFeedbackCard(data) {
    const takeId = data.takeId;
    if (data.audio?.fullUrl) takeAudio.set(takeId, data.audio.fullUrl);

    const obs = data.observations || {};
    const measureBits = [];
    if (obs.rate?.status === "valid") {
      measureBits.push(
        `속도 ${obs.rate.syllablesPerSec} 음절/초 <button type="button" class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(
          takeId
        )}">전체 녹음 듣기</button>`
      );
    } else if (obs.rate?.reason) {
      measureBits.push(`속도 보류: ${escapeHtml(obs.rate.reason)}`);
    }
    if (obs.strength?.status === "valid") {
      for (const w of obs.strength.words || []) {
        if (w.status !== "valid") continue;
        measureBits.push(
          `「${escapeHtml(w.surface)}」 ${w.relativeDb} dB <button type="button" class="btn btn--ghost btn--tiny" data-action="play-span" data-take="${escapeHtml(
            takeId
          )}" data-start="${w.start}" data-end="${w.end}">이 구간 듣기</button>`
        );
      }
    } else if (obs.strength?.reason) {
      measureBits.push(`강약 보류: ${escapeHtml(obs.strength.reason)}`);
    }
    if (obs.fluency?.status === "valid") {
      measureBits.push(
        `쉼 ${obs.fluency.pauseCount}회 · 비율 ${obs.fluency.pauseRatio}`
      );
      for (const p of (obs.fluency.internalPauses || []).slice(0, 2)) {
        measureBits.push(
          `녹음 중 ${p.duration}초 쉼 <button type="button" class="btn btn--ghost btn--tiny" data-action="play-span" data-take="${escapeHtml(
            takeId
          )}" data-start="${p.start}" data-end="${p.end}">이 구간 듣기</button>`
        );
      }
    }
    if (obs.pitch?.status === "valid") {
      const f0 = obs.pitch.f0?.mean != null ? `${obs.pitch.f0.mean} Hz` : "—";
      const delta =
        obs.pitch.endDeltaHz != null ? ` · 말끝 Δ ${obs.pitch.endDeltaHz} Hz` : "";
      measureBits.push(
        `F0 평균 ${f0}${delta} (${escapeHtml(obs.pitch.engine || "praat")})`
      );
    } else if (obs.pitch?.reason) {
      measureBits.push(`F0 보류: ${escapeHtml(obs.pitch.reason)}`);
    }
    if (obs.intensityPraat?.status === "valid" && obs.intensityPraat.intensity?.mean != null) {
      measureBits.push(
        `세기 평균 ${obs.intensityPraat.intensity.mean} dB (${escapeHtml(
          obs.intensityPraat.engine || "praat"
        )})`
      );
    }
    if (obs.formants?.vowels?.[0]?.f1 != null && obs.formants?.vowels?.[0]?.f2 != null) {
      const v = obs.formants.vowels[0];
      const approx = v.approximate ? " · 참고" : "";
      measureBits.push(
        `모음 F1 ${v.f1} Hz · F2 ${v.f2} Hz (${escapeHtml(
          obs.formants.engine || ""
        )}${approx})`
      );
    } else if (obs.formants?.status === "deferred" || obs.formants?.status === "held") {
      measureBits.push(`모음: ${escapeHtml(obs.formants.reason || "보류")}`);
    }

    const clipsHtml = (data.clips || [])
      .map(
        (c) =>
          `<p class="msg__clip-note">${escapeHtml(c.label)}${
            c.reason ? ` · ${escapeHtml(c.reason)}` : ""
          }</p>
           <audio controls preload="metadata" data-take="${escapeHtml(
             takeId
           )}" src="${escapeHtml(c.url)}"></audio>`
      )
      .join("");

    const align = data.alignment;
    let alignHtml = "";
    if (align?.mode === "free") {
      alignHtml = `<p class="msg__note">${escapeHtml(align.note || "자유답변 — 누락 판정 없음")}</p>`;
    } else if (align && align.matchRate != null) {
      alignHtml = `<p class="msg__note">일치율 ${(align.matchRate * 100).toFixed(0)}%
        ${
          align.misses?.length
            ? ` · 누락: ${align.misses.map((m) => escapeHtml(m.surface)).join(", ")}`
            : ""
        }</p>`;
    }

    const etriNote =
      data.etri?.status === "valid" && data.etri?.rawScore != null
        ? `<p class="msg__etri"><strong>발음평가 ${escapeHtml(
            String(data.etri.rawScore)
          )}</strong> / 5 · 이 회차 대본 기준 (ETRI)</p>`
        : data.etri?.status === "skipped"
          ? `<p class="msg__note">발음평가 해당 없음 (자유답변)</p>`
          : data.etri
            ? `<p class="msg__note">발음평가 보류${
                data.etri.reason ? ` — ${escapeHtml(data.etri.reason)}` : ""
              }</p>`
            : `<p class="msg__note">발음평가 보류</p>`;
    const mockNote =
      data.sttMode === "fallback" || data.sttProvider === "mock"
        ? `<p class="msg__note">모의 전사 — 이력·축 해금 근거로 쓰지 않습니다.</p>`
        : "";

    const scriptLine = data.scriptText
      ? `방금 읽은 대본 「${escapeHtml(data.scriptText)}」`
      : `방금 답한 질문 「${escapeHtml(data.question || "")}」`;

    return `
      <p class="msg__take">회차 ${escapeHtml(takeId)}</p>
      <p class="msg__note">${scriptLine}</p>
      <p>${escapeHtml(data.feedbackText || "분석 결과")}</p>
      ${alignHtml}
      <ul class="measure-list">${measureBits
        .map((b) => `<li>${b}</li>`)
        .join("")}</ul>
      ${etriNote}
      ${mockNote}
      ${
        data.transcript
          ? `<p class="msg__note">전사: ${escapeHtml(data.transcript)}</p>`
          : ""
      }
      ${clipsHtml || `<p class="msg__clip-note">구간 클립 없음</p>`}
      ${
        data.nextPrompt
          ? `<hr class="msg__rule" /><div class="msg__next">${scriptPromptHtml(
              data.nextScript,
              data.nextPrompt
            )}</div>`
          : ""
      }
      <p class="msg__note">${escapeHtml(
        data.mode === "live" || data.sttProvider === "elevenlabs"
          ? "LIVE STT+코칭 · 이 회차 저장됨"
          : data.mode === "partial"
            ? "부분 LIVE · 이 회차 저장됨"
            : "모의/폴백 모드"
      )}</p>
    `;
  }

  async function loadHistoryIntoChat() {
    if (!userId) return;
    try {
      const res = await fetch(`/api/history/${encodeURIComponent(userId)}`, fetchOpts);
      if (!res.ok) return;
      const hist = await res.json();
      renderAxes(hist.axes);
      const takes = Array.isArray(hist.takes) ? hist.takes.slice(-5) : [];
      for (const t of takes) {
        if (t.hasAudio) {
          takeAudio.set(t.id, `/api/takes/${userId}/${t.id}/audio`);
        }
        appendMessage(
          "ai",
          renderFeedbackCard({
            takeId: t.id,
            feedbackText: t.feedbackText,
            transcript: t.transcript,
            scriptText: t.scriptText,
            question: t.question,
            observations: t.observations,
            alignment: t.alignment,
            etri: t.etri,
            clips: t.clips,
            mode: t.mode,
            sttProvider: t.sttProvider,
            audio: t.hasAudio
              ? { takeId: t.id, fullUrl: `/api/takes/${userId}/${t.id}/audio` }
              : null,
          }),
          `AI 코치 · 회차 ${t.id}`,
          t.id
        );
      }
      if (hist.habitSummary) {
        appendMessage(
          "ai",
          `<p class="msg__note">누적 관찰: ${escapeHtml(hist.habitSummary)}</p>`,
          "이력"
        );
      }
    } catch {
      /* ignore history load errors — new session still works */
    }
  }

  async function reanalyzeTake(takeId) {
    if (!userId || !takeId || sending) return;
    sending = true;
    setStatus("같은 회차 다시 분석 중…");
    try {
      const res = await fetch(
        `/api/takes/${encodeURIComponent(userId)}/${encodeURIComponent(takeId)}/reanalyze`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
          },
          body: JSON.stringify({}),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(
          data.reason || data.error || `재분석 실패 (${res.status})`,
          false
        );
        appendMessage(
          "ai",
          `<p class="msg__take">회차 ${escapeHtml(takeId)}</p>
           <p>재분석 실패 — ${escapeHtml(data.failedAt || "unknown")}: ${escapeHtml(
             data.reason || data.error || res.statusText
           )}</p>`,
          "AI 코치"
        );
        return;
      }
      if (data.audio?.fullUrl) takeAudio.set(takeId, data.audio.fullUrl);
      renderAxes(data.axes);
      appendMessage(
        "ai",
        renderFeedbackCard({
          ...data,
          feedbackText: data.reusedTranscript
            ? "같은 회차 재분석 완료 (전사 재사용)."
            : data.feedbackText,
          transcript: data.transcript,
        }),
        `AI 코치 · 재분석 ${takeId}`,
        takeId
      );
      setStatus("재분석 완료");
    } catch (err) {
      setStatus("재분석 네트워크 오류");
    } finally {
      sending = false;
    }
  }

  async function playTakeSpan(takeId, start, end) {
    const url = takeAudio.get(takeId) || `/api/takes/${userId}/${takeId}/audio`;
    const audio = new Audio(url);
    audio.currentTime = Math.max(0, Number(start) || 0);
    const stopAt = Number(end);
    await audio.play().catch(() => setStatus("재생 실패 — 파일을 확인하세요."));
    if (Number.isFinite(stopAt)) {
      const onTime = () => {
        if (audio.currentTime >= stopAt) {
          audio.pause();
          audio.removeEventListener("timeupdate", onTime);
        }
      };
      audio.addEventListener("timeupdate", onTime);
    }
  }

  async function sendPending() {
    if (!pendingBlob || !profile || !userId || sending) return;
    if (recording) stopRecording(false);

    const blob = pendingBlob;
    const localUrl = URL.createObjectURL(blob);
    const frozenScript = currentScript;
    clearPending();
    sending = true;
    btnSend.disabled = true;
    setStatus("분석 중… WAV → STT → 측정 → 코칭");

    if (draftBubble) {
      draftBubble.remove();
      draftBubble = null;
    }

    appendMessage(
      "user",
      `<p>음성 메시지</p><audio controls preload="metadata" src="${localUrl}"></audio>`,
      "나"
    );

    const pendingAi = appendMessage(
      "ai",
      `<p class="msg__pending">듣고 분석하는 중이에요…</p>`,
      "AI 코치"
    );

    try {
      const form = new FormData();
      const ext = blob.type.includes("mp4")
        ? "m4a"
        : blob.type.includes("mpeg")
          ? "mp3"
          : blob.type.includes("wav")
            ? "wav"
            : "webm";
      form.append("audio", blob, `take.${ext}`);
      form.append("userId", userId);
      form.append("script", frozenScript?.answer || frozenScript?.scriptText || "");
      form.append("scriptText", frozenScript?.answer || "");
      form.append("scriptId", frozenScript?.id || "");
      form.append("question", frozenScript?.question || "");
      form.append("age", profile.age);
      form.append("job", profile.jobTitle || profile.job);
      form.append("jobId", profile.jobId || "");
      form.append("jobTitle", profile.jobTitle || profile.job || "");
      form.append("jobDuties", profile.jobDuties || "");
      form.append("goal", profile.goal || "");
      form.append("experience", profile.experience || "");
      if (profile.genderGroup) form.append("genderGroup", profile.genderGroup);
      form.append("situation", profile.situation);
      form.append("practiceMode", profile.practiceMode);
      if (frozenScript?.searchSource) {
        form.append("searchSource", JSON.stringify(frozenScript.searchSource));
      }
      if (frozenScript?.generationSource) {
        form.append("generationSource", frozenScript.generationSource);
      }
      if (frozenScript?.corpus === "aihub:71592" && frozenScript?.searchSource?.caseId) {
        form.append("corpus", "aihub:71592");
        form.append("aihubCaseId", frozenScript.aihubCaseId || frozenScript.searchSource.caseId);
      }
      if (frozenScript?.strengthTargets) {
        form.append("strengthTargets", JSON.stringify(frozenScript.strengthTargets));
      }

      const res = await fetch("/api/analyze", {
        ...fetchOpts,
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `analyze ${res.status}`);
      }
      const data = await res.json();
      setModeBadge(data.providers);
      renderAxes(data.axes);
      if (data.nextScript) currentScript = data.nextScript;

      pendingAi.dataset.takeId = data.takeId;
      pendingAi.querySelector(".msg__body").innerHTML = renderFeedbackCard(data);
      pendingAi.querySelector(".msg__label").textContent = `AI 코치 · 회차 ${data.takeId}`;
      setStatus("피드백 도착 · 이 회차 오디오는 이 카드에 고정됩니다.");
    } catch (err) {
      console.warn(err);
      pendingAi.querySelector(".msg__body").innerHTML = `
        <p>분석에 실패했습니다. 잠시 후 다시 시도해 주세요.</p>
        <p class="msg__note">${escapeHtml(String(err.message || err))}</p>`;
      setStatus("분석 실패");
    } finally {
      sending = false;
      btnSend.disabled = !pendingBlob;
      scrollToBottom();
    }
  }

  async function fetchNextScript() {
    if (!userId || !profile) return;
    try {
      const res = await fetch("/api/scripts/next", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          situation: profile.situation,
          practiceMode: profile.practiceMode,
          job: profile.jobTitle || profile.job,
          jobId: profile.jobId,
          jobTitle: profile.jobTitle || profile.job,
          jobDuties: profile.jobDuties || "",
          occupationHint: profile.occupationHint || "",
          goal: profile.goal,
          experience: profile.experience || "",
        }),
      });
      if (!res.ok) throw new Error("next failed");
      const data = await res.json();
      currentScript = data.script;
      appendMessage("ai", scriptPromptHtml(data.script, data.prompt), "AI 코치 · 다음 대본");
    } catch (err) {
      setStatus("다음 대본을 가져오지 못했습니다.");
    }
  }

  async function playTts(text) {
    setStatus("참고 발화 요청 중…");
    try {
      const res = await fetch("/api/tts", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.message || data.reason || "참고 발화 준비 중");
        return;
      }
      const audio = new Audio(data.url);
      await audio.play();
      setStatus("참고 발화 재생");
    } catch {
      setStatus("참고 발화 준비 중");
    }
  }

  messagesEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    if (action === "next-script") fetchNextScript();
    if (action === "tts") playTts(btn.getAttribute("data-text") || "");
    if (action === "play-full") {
      const takeId = btn.getAttribute("data-take");
      playTakeSpan(takeId, 0, Infinity);
    }
    if (action === "reanalyze") {
      reanalyzeTake(btn.getAttribute("data-take"));
    }
    if (action === "play-span") {
      playTakeSpan(
        btn.getAttribute("data-take"),
        btn.getAttribute("data-start"),
        btn.getAttribute("data-end")
      );
    }
  });

  axisList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-axis]");
    if (!btn) return;
    const id = btn.getAttribute("data-axis");
    const hints = {
      rate: "음절 수와 발화 시간이 확인된 녹음 1건이 필요합니다.",
      clarity: "서로 다른 모음 2종 × 유효 녹음 2건. Praat 설치 시 F1·F2 측정.",
      strength: "같은 녹음에서 유효 어절 2개(예: 예약/변경 과제).",
      fluency: "두 구절 발화 + 쉼 분석 유효 1건.",
      impression: "목표·참고음·대본이 맞는 비교 1건 — 참고 발화 준비 중일 수 있음.",
    };
    appendMessage("ai", `<p>${escapeHtml(hints[id] || "")}</p>`, "축 안내");
  });

  profileForm.addEventListener("submit", (e) => {
    e.preventDefault();
    syncJobHiddenFields();
    const age = document.getElementById("age").value.trim();
    const jobId = document.getElementById("job-id")?.value.trim() || "custom";
    const jobTitle = document.getElementById("job")?.value.trim() || "";
    const jobDuties = document.getElementById("job-duties")?.value.trim() || "";
    const occupationHint =
      document.getElementById("occupation-hint")?.value.trim() || "";
    const goal = document.getElementById("goal").value.trim();
    const experience = document.getElementById("experience")?.value.trim() || "";
    const genderRaw =
      profileForm.querySelector('input[name="genderGroup"]:checked')?.value || "";
    const genderGroup =
      genderRaw === "male" || genderRaw === "female" ? genderRaw : null;
    const situation =
      profileForm.querySelector('input[name="situation"]:checked')?.value || "면접";
    let practiceMode = "read";
    if (situation === "현장") practiceMode = "field";
    else {
      practiceMode =
        profileForm.querySelector('input[name="practiceMode"]:checked')?.value || "read";
    }
    if (!age || !jobTitle || jobTitle === "기타") {
      setStatus("희망 직무를 직접 입력해 주세요.");
      return;
    }
    const accessCode = document.getElementById("access-code")?.value.trim() || "";
    profile = {
      age,
      job: jobTitle,
      jobId: jobId || "custom",
      jobTitle,
      jobDuties,
      occupationHint: occupationHint || null,
      situation,
      practiceMode,
      goal,
      experience,
      genderGroup,
      accessCode,
    };
    startChat();
  });

  loadOccupations();

  btnReset.addEventListener("click", resetToOnboarding);
  btnRecord.addEventListener("click", () => {
    if (recording) stopRecording(false);
    else startRecording();
  });
  btnSend.addEventListener("click", sendPending);
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    if (recording) stopRecording(true);
    setPendingBlob(file, "파일");
    previewUserRecording(file, true);
  });
  window.addEventListener("beforeunload", () => stopRecording(true));

  fetch("/api/health", fetchOpts)
    .then((r) => r.json())
    .then((d) => {
      const wrap = document.getElementById("access-code-wrap");
      if (wrap && d.accessCodeRequired) wrap.hidden = false;
      if (d.providers) setModeBadge(d.providers);
    })
    .catch(() => {});
})();
