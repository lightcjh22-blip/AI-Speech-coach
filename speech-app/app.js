/**
 * Speech coach client — profile + chat + record/upload → /api/analyze
 * Works with live OpenAI backends or server-side mock/fallback.
 */

(() => {
  const onboarding = document.getElementById("onboarding");
  const chat = document.getElementById("chat");
  const profileForm = document.getElementById("profile-form");
  const profileSummary = document.getElementById("profile-summary");
  const messagesEl = document.getElementById("messages");
  const btnRecord = document.getElementById("btn-record");
  const btnRecordLabel = document.getElementById("btn-record-label");
  const btnSend = document.getElementById("btn-send");
  const btnReset = document.getElementById("btn-reset");
  const fileInput = document.getElementById("file-input");
  const recStatus = document.getElementById("rec-status");
  const modeBadge = document.getElementById("mode-badge");

  const USER_KEY = "speechCoachUserId";

  /** @type {{ age: string, job: string, situation: string } | null} */
  let profile = null;
  /** @type {string} */
  let userId = localStorage.getItem(USER_KEY) || "";
  /** @type {string} */
  let currentScript = "";
  /** @type {string[]} */
  let scriptPool = [];
  /** @type {Blob | null} */
  let pendingBlob = null;
  /** @type {MediaRecorder | null} */
  let mediaRecorder = null;
  /** @type {MediaStream | null} */
  let mediaStream = null;
  /** @type {BlobPart[]} */
  let chunks = [];
  let recording = false;
  let sending = false;
  let draftBubble = null;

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
    const label =
      providers.mode === "live"
        ? "LIVE · Whisper+LLM"
        : providers.mode === "partial"
          ? "부분 LIVE"
          : "모의 모드";
    modeBadge.textContent = label;
    modeBadge.dataset.mode = providers.mode;
    modeBadge.hidden = false;
    modeBadge.title = providers.hasApiKey
      ? "OPENAI_API_KEY 감지됨"
      : "OPENAI_API_KEY 없음 — 서버 폴백 피드백";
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

  /**
   * @param {"ai"|"user"} role
   * @param {string} htmlInner
   * @param {string} [label]
   */
  function appendMessage(role, htmlInner, label) {
    const wrap = document.createElement("article");
    wrap.className = `msg msg--${role}`;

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

  async function startChat() {
    onboarding.hidden = true;
    chat.hidden = false;
    messagesEl.innerHTML = "";
    clearPending();
    setStatus("세션 준비 중…");

    profileSummary.textContent = `${profile.age}세 · ${profile.job} · ${profile.situation}`;

    try {
      const res = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId || undefined,
          age: profile.age,
          job: profile.job,
          situation: profile.situation,
        }),
      });
      if (!res.ok) throw new Error(`session ${res.status}`);
      const data = await res.json();
      userId = data.userId;
      localStorage.setItem(USER_KEY, userId);
      currentScript = data.script;
      scriptPool = data.scripts || [];
      setModeBadge(data.providers);

      const habitNote = data.habitSummary
        ? `<p style="margin:0.65rem 0 0;color:var(--text-muted);font-size:0.85rem;">이전 습관 메모: ${escapeHtml(data.habitSummary)}</p>`
        : "";

      appendMessage(
        "ai",
        `<p>반가워요. <strong>${escapeHtml(profile.job)}</strong> ${escapeHtml(
          profile.situation
        )} 연습부터 시작할게요.</p>
         <p class="msg__script">「${escapeHtml(currentScript)}」</p>
         <p style="margin:0.65rem 0 0;color:var(--text-muted);font-size:0.85rem;">아래 녹음 버튼으로 읽어 주세요. 파일 업로드도 가능합니다.</p>
         ${habitNote}`,
        "AI 코치 · 연습 대사"
      );
      setStatus("");
    } catch (err) {
      console.warn(err);
      setStatus("서버에 연결할 수 없습니다. npm start 후 다시 시도하세요.");
      appendMessage(
        "ai",
        `<p>백엔드에 연결하지 못했습니다. <code>cd speech-app && npm start</code> 로 서버를 켠 뒤 새로고침해 주세요.</p>`,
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
      setStatus("MediaRecorder를 시작할 수 없습니다. 파일 업로드를 이용해 주세요.");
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
      } else {
        setStatus("녹음 데이터가 비어 있습니다. 다시 시도해 주세요.");
      }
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

  async function sendPending() {
    if (!pendingBlob || !profile || !userId || sending) return;
    if (recording) stopRecording(false);

    const blob = pendingBlob;
    const localUrl = URL.createObjectURL(blob);
    clearPending();
    sending = true;
    btnSend.disabled = true;
    setStatus("분석 중… STT → 피드백");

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
      form.append("script", currentScript);
      form.append("age", profile.age);
      form.append("job", profile.job);
      form.append("situation", profile.situation);

      const res = await fetch("/api/analyze", { method: "POST", body: form });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `analyze ${res.status}`);
      }
      const data = await res.json();
      setModeBadge(data.providers);
      currentScript = data.nextScript || currentScript;

      const clipsHtml = (data.clips || [])
        .map(
          (c) =>
            `<p class="msg__clip-note">${escapeHtml(c.label)}${
              c.reason ? ` · ${escapeHtml(c.reason)}` : ""
            }</p>
             <audio controls preload="metadata" src="${escapeHtml(c.url)}"></audio>`
        )
        .join("");

      const modeNote =
        data.mode === "live"
          ? "Whisper STT + LLM 피드백"
          : data.mode === "partial"
            ? "일부 API 연결 · 나머지는 폴백"
            : "모의 모드 (OPENAI_API_KEY 미설정 시 폴백)";

      const habits =
        Array.isArray(data.habits) && data.habits.length
          ? `<p style="margin:0.5rem 0 0;font-size:0.8rem;color:var(--text-muted);">습관 태그: ${data.habits
              .map((h) => escapeHtml(h))
              .join(" · ")}</p>`
          : "";

      pendingAi.querySelector(".msg__body").innerHTML = `
        <p>${escapeHtml(data.feedbackText)}</p>
        ${habits}
        ${
          data.transcript
            ? `<p style="margin:0.55rem 0 0;font-size:0.8rem;color:var(--text-muted);">전사: ${escapeHtml(
                data.transcript
              )}</p>`
            : ""
        }
        ${clipsHtml || `<p class="msg__clip-note">구간 클립 없음 (타임스탬프/ffmpeg 조건 미충족)</p>`}
        <p class="msg__script">다음 대사 「${escapeHtml(data.nextScript || currentScript)}」</p>
        <p style="margin:0.55rem 0 0;color:var(--text-muted);font-size:0.78rem;">${escapeHtml(modeNote)}</p>
      `;
      pendingAi.querySelector(".msg__label").textContent = "AI 코치 · 피드백";
      setStatus("피드백이 도착했습니다. 다시 녹음해 보세요.");
    } catch (err) {
      console.warn(err);
      pendingAi.querySelector(".msg__body").innerHTML = `
        <p>분석에 실패했습니다. 서버 로그를 확인하거나 잠시 후 다시 시도해 주세요.</p>
        <p style="margin:0.5rem 0 0;color:var(--text-muted);font-size:0.8rem;">${escapeHtml(
          String(err.message || err)
        )}</p>`;
      setStatus("분석 실패");
    } finally {
      sending = false;
      btnSend.disabled = !pendingBlob;
      scrollToBottom();
    }
  }

  /* —— Events —— */
  profileForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const age = /** @type {HTMLInputElement} */ (document.getElementById("age")).value.trim();
    const job = /** @type {HTMLInputElement} */ (document.getElementById("job")).value.trim();
    const situationEl = /** @type {HTMLInputElement | null} */ (
      profileForm.querySelector('input[name="situation"]:checked')
    );
    const situation = situationEl ? situationEl.value : "면접";
    if (!age || !job) return;
    profile = { age, job, situation };
    startChat();
  });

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

  window.addEventListener("beforeunload", () => {
    stopRecording(true);
  });

  // Warm health check for badge
  fetch("/api/health")
    .then((r) => r.json())
    .then((d) => setModeBadge(d.providers))
    .catch(() => {});
})();
