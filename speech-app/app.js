/**
 * Speech coach skeleton — MediaRecorder stub + mock AI feedback.
 * No real STT / LLM / ffmpeg.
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

  /** @type {{ age: string, job: string, situation: string } | null} */
  let profile = null;

  /** @type {Blob | null} */
  let pendingBlob = null;

  /** @type {MediaRecorder | null} */
  let mediaRecorder = null;

  /** @type {MediaStream | null} */
  let mediaStream = null;

  /** @type {BlobPart[]} */
  let chunks = [];

  let recording = false;
  let turn = 0;

  const scripts = {
    면접: [
      "안녕하세요. 저는 귀사의 비전과 팀 문화에 깊이 공감하여 지원했습니다. 특히 협업 속에서 문제를 끝까지 풀어내는 태도를 강점으로 생각합니다.",
      "갈등이 생길 때는 먼저 상대의 목표를 확인한 뒤, 공통 지표를 정해 합의점을 찾습니다. 지난 프로젝트에서도 이 방식으로 일정을 지켜 냈습니다.",
    ],
    발표: [
      "오늘은 우리 팀의 분기 성과와 다음 실험 계획을 짧게 공유하겠습니다. 핵심은 사용자 이탈을 줄인 실험 두 가지입니다.",
      "실험 A는 온보딩 문구를 단순화했고, 실험 B는 첫 화면 로딩을 줄였습니다. 결과적으로 완주율이 12% 올랐습니다.",
    ],
  };

  const mockFeedbacks = [
    {
      text: "어미가 살짝 올라가 미성숙·불안정한 인상이 날 수 있어요. 문장 끝을 안정적으로 내리면 신뢰감이 살아납니다. 아래 클립은 어미 구간 예시입니다.",
      clipLabel: "피드백 구간 클립 · 어미 상승",
    },
    {
      text: "전달력은 좋아요. 다만 단어가 짧게 끊기는 구간이 있습니다. 호흡을 한 박 더 이어 주면 자연스러워집니다.",
      clipLabel: "피드백 구간 클립 · 끊김 구간",
    },
    {
      text: "종결 톤은 이전보다 안정적입니다. 어두 자음이 뭉개지지 않게 앞쪽에서 또렷이 내보세요. 같은 대사로 한 번 더 연습해 볼까요?",
      clipLabel: "피드백 구간 클립 · 어두 조음",
    },
  ];

  function setStatus(text, isRecording = false) {
    recStatus.textContent = text;
    recStatus.classList.toggle("is-recording", isRecording);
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
   * @param {string} htmlInner — trusted app-built HTML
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
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) {
      return "";
    }
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  }

  function createSilentWavBlob(durationSec = 0.4) {
    const sampleRate = 8000;
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, numSamples * 2, true);
    return new Blob([buffer], { type: "audio/wav" });
  }

  function setPendingBlob(blob, sourceLabel) {
    if (pendingBlob) {
      /* previous object URLs live on DOM audio elements — leave them */
    }
    pendingBlob = blob;
    btnSend.disabled = !blob;
    setStatus(blob ? `${sourceLabel} 준비됨 · 보내기를 누르세요` : "");
  }

  function clearPending() {
    pendingBlob = null;
    btnSend.disabled = true;
  }

  function startChat() {
    onboarding.hidden = true;
    chat.hidden = false;
    messagesEl.innerHTML = "";
    turn = 0;
    clearPending();
    setStatus("");

    profileSummary.textContent = `${profile.age}세 · ${profile.job} · ${profile.situation}`;

    const list = scripts[profile.situation] || scripts["면접"];
    const script = list[0];

    appendMessage(
      "ai",
      `<p>반가워요. <strong>${escapeHtml(profile.job)}</strong> ${escapeHtml(
        profile.situation
      )} 연습부터 시작할게요.</p>
       <p class="msg__script">「${escapeHtml(script)}」</p>
       <p style="margin:0.65rem 0 0;color:var(--text-muted);font-size:0.85rem;">아래 녹음 버튼으로 읽어 주세요. 파일 업로드도 가능합니다.</p>`,
      "AI 코치 · 연습 대사"
    );
  }

  function resetToOnboarding() {
    stopRecording(true);
    clearPending();
    chat.hidden = true;
    onboarding.hidden = false;
    setStatus("");
  }

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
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

  /** Show a local user bubble for the pending take (replaced conceptually on send). */
  let draftBubble = null;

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

  function sendPending() {
    if (!pendingBlob || !profile) return;
    if (recording) stopRecording(false);

    const blob = pendingBlob;
    const url = URL.createObjectURL(blob);
    clearPending();
    setStatus("피드백 준비 중…");

    if (draftBubble) {
      draftBubble.remove();
      draftBubble = null;
    }

    appendMessage(
      "user",
      `<p>음성 메시지</p><audio controls preload="metadata" src="${url}"></audio>`,
      "나"
    );

    const fb = mockFeedbacks[turn % mockFeedbacks.length];
    turn += 1;

    const clipBlob = blob.size > 0 ? blob : createSilentWavBlob();
    const clipUrl = URL.createObjectURL(clipBlob);

    window.setTimeout(() => {
      const nextScript =
        (scripts[profile.situation] || scripts["면접"])[turn % 2] ||
        (scripts[profile.situation] || scripts["면접"])[0];

      appendMessage(
        "ai",
        `<p>${escapeHtml(fb.text)}</p>
         <p class="msg__clip-note">${escapeHtml(fb.clipLabel)}</p>
         <audio controls preload="metadata" src="${clipUrl}"></audio>
         <p class="msg__script">다음 대사 「${escapeHtml(nextScript)}」</p>
         <p style="margin:0.55rem 0 0;color:var(--text-muted);font-size:0.85rem;">(모의 피드백 — 실제 STT/분석은 아직 연결되지 않았습니다)</p>`,
        "AI 코치 · 피드백"
      );
      setStatus("피드백이 도착했습니다. 다시 녹음해 보세요.");
    }, 700);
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
    if (recording) {
      stopRecording(false);
    } else {
      startRecording();
    }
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
})();
