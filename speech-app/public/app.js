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
  const btnSpeakingProfile = document.getElementById("btn-speaking-profile");
  const radarSvg = document.getElementById("radar-svg");
  const profileScreen = document.createElement('section');
  profileScreen.id = 'speaking-profile-screen';
  profileScreen.className = 'screen screen--profile';
  profileScreen.hidden = true;
  profileScreen.setAttribute('aria-labelledby','speaking-profile-title');
  profileScreen.innerHTML = `<header class="profile-page-header"><button type="button" id="btn-profile-back" class="btn" aria-label="코치 대화로 돌아가기">← 대화로</button><span>말결 · 내 말하기</span><button type="button" id="btn-profile-restart" class="btn" aria-label="초기화: 오프닝부터 다시 시작" title="녹음과 분석 기록을 삭제하고 처음부터 다시 시작합니다">↻ 초기화</button></header>
    <div class="profile-page-scroll"><div class="profile-page-intro"><p class="profile-eyebrow">나의 말하기 기록</p><h1 id="speaking-profile-title" tabindex="-1">내 말하기 프로필</h1><p id="profile-window-note"></p></div>
    <div id="axis-report"></div>
    <section class="profile-chart-card" aria-labelledby="profile-chart-title"><h2 id="profile-chart-title">10건씩 보는 말하기 변화</h2><p id="radar-note" class="profile-chart-note">실선은 이번 평균, 점선은 직전 평균이에요. 바깥쪽일수록 측정값이 커요.</p><div id="profile-radar-slot"></div><div id="radar-values"></div><p id="profile-axis-detail" class="profile-axis-detail" aria-live="polite">항목을 누르면 관찰 기준과 근거를 볼 수 있어요.</p></section>
    <div id="profile-content"></div></div>
    <footer class="profile-audio-bar"><span id="profile-audio-status" role="status">근거 녹음을 선택하면 여기서 들을 수 있어요.</span><button type="button" class="btn" data-action="stop-audio">재생 중지</button></footer>`;
  chat.after(profileScreen);
  profileScreen.querySelector('#profile-radar-slot').appendChild(document.getElementById('radar-panel'));
  const profileContent = profileScreen.querySelector('#profile-content');
  let profileReturnFocus = null;

  const USER_KEY = "speechCoachUserId";
  const AXIS_ORDER = ["rate", "clarity", "strength", "fluency", "impression"];
  const fetchOpts = { credentials: "include" };

  let lastChatDay = "";
  let profile = null;
  let userId = localStorage.getItem(USER_KEY) || "";
  /** @type {object|null} */
  let currentScript = null;
  const pinnedScript=document.createElement('details');
  pinnedScript.className='pinned-script'; pinnedScript.hidden=true;
  pinnedScript.innerHTML='<summary>이번 대본 펼쳐 보기</summary><p></p>';
  chat.querySelector('header')?.after(pinnedScript);
  function updatePinnedScript() {
    const text=currentScript?.answer || currentScript?.question || '';
    pinnedScript.hidden=!text;
    pinnedScript.querySelector('p').innerHTML=semanticScriptHtml(text,currentScript?.semanticAnalysis,currentScript?.practiceGoal);
  }
  let frozenScript = null;
  let pendingBlob = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let chunks = [];
  let recording = false;
  let sending = false;
  let changingScript = false;
  let draftBubble = null;
  let speakingProfile = null;
  /** takeId → audio URLs for isolated playback */
  const takeAudio = new Map();

  function setStatus(text, isRecording = false) {
    recStatus.textContent = text;
    if (!profileScreen.hidden) document.getElementById('profile-audio-status').textContent = text;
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
    };
    modeBadge.title = [
      keys.elevenlabs ? "ElevenLabs 키 있음" : "ElevenLabs 없음",
      keys.openai ? "OpenAI 키 있음" : "OpenAI 없음 → 코칭 폴백",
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

  function formatChatClock(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  }

  function formatChatDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "long",
      day: "numeric",
      weekday: "long",
    }).format(d);
  }

  function seoulDayKey(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  }

  function ensureDateSeparator(iso) {
    const day = seoulDayKey(iso);
    if (!day || day === lastChatDay) return;
    lastChatDay = day;
    const sep = document.createElement("p");
    sep.className = "chat-date";
    sep.textContent = formatChatDate(iso);
    messagesEl.appendChild(sep);
  }

  function messageLabel(role, label, whenIso) {
    const clock = formatChatClock(whenIso);
    if (!clock) return label || "";
    const kind = role === "user" ? "보낸 시간" : "답한 시간";
    return `${label || (role === "user" ? "나" : "AI 코치")} · ${kind} ${clock}`;
  }

  function setMessageTime(wrap, role, label, whenIso) {
    if (!wrap) return;
    ensureDateSeparator(whenIso);
    const lab = wrap.querySelector(".msg__label");
    if (lab) lab.textContent = messageLabel(role, label, whenIso);
  }

  function appendMessage(role, htmlInner, label, takeId, whenIso) {
    const stamp = whenIso || new Date().toISOString();
    ensureDateSeparator(stamp);
    const wrap = document.createElement("article");
    wrap.className = `msg msg--${role}`;
    if (takeId) wrap.dataset.takeId = takeId;

    if (label) {
      const lab = document.createElement("p");
      lab.className = "msg__label";
      lab.textContent = messageLabel(role, label, stamp);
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
    window.__speechAxes = axes;
    axesSummary.textContent =
      axes.label || `분석 가능한 항목 ${axes.unlockedCount || 0}개 / 5개`;
    axesSummary.setAttribute('aria-label', `${axesSummary.textContent}, 프로필 열기`);
    axisList.innerHTML = "";
    for (const id of AXIS_ORDER) {
      const a = axes.axes?.[id];
      if (!a) continue;
      const li = document.createElement("li");
      li.className = "axis-item" + (a.unlocked ? " is-open" : "");
      li.innerHTML = `<button type="button" class="axis-item__btn" data-axis="${id}">
        <span class="axis-item__name">${escapeHtml(a.label)}</span>
        <span class="axis-item__state">${
          a.preparing ? "준비 중" : a.unlocked ? "열림" : "잠김"
        }</span>
        ${a.badge ? `<span class="axis-item__badge">${escapeHtml(a.badge)}</span>` : ""}
      </button>`;
      axisList.appendChild(li);
    }
    drawRadar(axes);
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(`speechCoachSeenAxes:${userId}`) || '[]'); } catch {}
    if (!Array.isArray(seen)) seen = [];
    const unseen = AXIS_ORDER.some(id => axes.axes?.[id]?.unlocked && !seen.includes(id));
    axesSummary.classList.toggle('has-new-axes', unseen && profileScreen.hidden);
    axesSummary.title = unseen ? '새로 분석 가능한 항목이 있어요. 프로필에서 확인하세요.' : '내 말하기 프로필 열기';
  }

  function drawRadar(axes) {
    if (!radarSvg) return;
    const data=speakingProfile?.radar;
    const rows=AXIS_ORDER.map(id=>data?.axes.find(a=>a.id===id) || {label:axes?.axes?.[id]?.label||id});
    const point=(i,r)=>{
      const angle=-Math.PI/2+i*2*Math.PI/5;
      return [160+Math.cos(angle)*r,124+Math.sin(angle)*r];
    };
    const fmt=n=>String(+n.toFixed(2));
    const value=(n,a)=>Number.isFinite(n)?fmt(n)+a.unit:'—';
    const shape=(key,old)=>{
      const pts=rows.map((a,i)=>Number.isFinite(a[key])?point(i,a[key]*80):null);
      const color=old?'#965032':'#096452';
      const lines=pts.map((p,i)=>p && pts[(i+1)%5]?'M'+p+' L'+pts[(i+1)%5]:'').join(' ');
      return `<g data-series="${key}" stroke="${color}" stroke-width="2">
        <path d="${lines}" fill="none" ${old?'stroke-dasharray="5 4"':''}/>
        ${pts.map(p=>p?`<circle cx="${p[0]}" cy="${p[1]}" r="${old?5:2.7}" fill="${old?'none':color}"/>`:'').join('')}</g>`;
    };
    const labels=rows.map((a,i)=>{
      const [x,y]=point(i,111);
      return `<text x="${x}" y="${y}" text-anchor="middle" fill="#203c34" font-size="11">${escapeHtml(a.label)}<tspan x="${x}" dy="14">${escapeHtml(value(a.current,a))}</tspan></text>`;
    }).join('');
    radarSvg.setAttribute('viewBox','0 0 320 245');
    radarSvg.innerHTML=`<title>다섯 축의 평균 변화</title>
      ${[20,40,60,80].map(r=>`<polygon points="${rows.map((_,i)=>point(i,r)).join(' ')}" fill="none" stroke="#203c3430"/>`).join('')}
      <path d="${rows.map((_,i)=>'M160 124 L'+point(i,80)).join(' ')}" stroke="#203c3435"/>
      ${shape('previousRadius',true)}${shape('radius',false)}${labels}`;
    const batch=data?.batch||0, pending=data?.pending||0;
    document.getElementById('radar-note').textContent=(batch?
      `이번 ${batch*10-9}~${batch*10}건(실선) · ${batch>1?'직전 '+(batch*10-19)+'~'+(batch*10-10)+'건(점선)':'첫 기준선'} · 다음 갱신 ${pending}/10건`:
      `첫 평균 준비 중 ${pending}/10건 · 현재는 중간 평균이에요.`)+
      ' 바깥쪽일수록 측정값이 커요. 속도와 강약은 첫 평균이 기준이고, 비율은 0~100%예요. 큰 값이 항상 더 좋은 건 아니에요.';
    document.getElementById('radar-values').innerHTML=data?.size ? rows.map(a=>{
      const delta=a.delta==null?'':` (${a.delta>0?'+':''}${fmt(a.delta)}${a.unit==='%'?'%p':a.unit})`;
      return `<div class="radar-stat"><b>${escapeHtml(a.label)}</b><span>측정 ${a.count}/${data.size}건 · ${Math.round(a.count/data.size*100)}%</span>
        <progress max="${data.size}" value="${a.count}" aria-label="${escapeHtml(a.label)} 측정률"></progress>
        <small>${escapeHtml(a.metric)} · ${escapeHtml((batch>1?value(a.before,a)+' → ':'')+value(a.current,a)+delta)}</small></div>`;
    }).join('')+'<p class="profile-chart-note">측정률은 평균에 사용한 녹음의 비율이에요. — 표시는 비교할 자료가 없다는 뜻이에요.</p>':'';
  }

  function highlightScriptHtml(text, goal) {
    const source = String(text || "");
    const marks = (goal?.targets || [])
      .filter((item) => item && item.surfaceText && (item.role === "primary"))
      .slice(0, 1).map((item) => item.surfaceText);
    if (!marks.length) return escapeHtml(source);
    const tokens = source.split(/(\s+)/);
    const seen = {};
    return tokens
      .map((token) => {
        const bare = token.replace(/[.,!?…]+$/g, "");

        const hit = marks.find((surface) => bare === surface);
        if (!hit) return escapeHtml(token);
        seen[hit] = (seen[hit] || 0) + 1;
        const target = (goal.targets || []).find(
          (item) =>
            item.surfaceText === hit &&
            Number(item.occurrence || 1) === seen[hit] &&
            item.role === "primary"
        );
        if (!target) return escapeHtml(token);
        const focus = target.displayText && bare.startsWith(target.displayText) ? target.displayText : bare;
        const letters = s=>s.replace(/[^\p{L}\p{N}]/gu, "").length;
        if (letters(focus) > Math.floor(letters(source) * .30)) return escapeHtml(token);
        return `<span class="goal-word">${escapeHtml(focus)}</span>${escapeHtml(token.slice(focus.length))}`;
      })
      .join("");
  }

  function scriptWithBreaksHtml(text, goal) {
    const source = String(text || "");
    const boundary = goal?.phraseBoundary;
    if (goal?.id !== "meaningful_pause" || !boundary?.beforeSurface) {
      return highlightScriptHtml(source, goal);
    }
    const at = [...source.matchAll(/\S+/g)][boundary.beforeIndex];
    const idx = at?.[0].startsWith(boundary.beforeSurface) ? at.index : source.indexOf(boundary.beforeSurface);
    if (idx < 0) return highlightScriptHtml(source, goal);
    let cut = idx + boundary.beforeSurface.length;
    while (cut < source.length && /[.,!?…]/.test(source[cut])) cut += 1;
    const left = source.slice(0, cut);
    const right = source.slice(cut).replace(/^\s+/, "");
    return `${highlightScriptHtml(left, goal)}<span class="semantic-pause" aria-hidden="true"> V </span>${highlightScriptHtml(
      right,
      goal
    )}`;
  }

  function practiceGoalHtml(goal) {
    if (!goal?.title) return "";
    return `
      <div class="practice-goal">
        <p class="practice-goal__title">이번 연습 | ${escapeHtml(goal.title)}</p>
        <p class="practice-goal__instruction">${escapeHtml(goal.instruction || "")}</p>
        <p class="practice-goal__purpose">${escapeHtml(goal.purpose || "")}</p>
      </div>`;
  }

  function scriptPromptHtml(script, prompt) {
    const p = prompt || {};
    const speaking = p.speaking || script?.answer || "";
    const goal = script?.practiceGoal || null;
    const free = (script?.mode || profile?.practiceMode) === "free";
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
    const corpusUsed = script?.corpus === 'aihub:71592' && Boolean(script?.aihubCaseId || script?.searchSource?.caseId);
    const sourceText = corpusUsed
      ? (script?.generationSource === 'aihub_local' ? 'AI-Hub 면접 사례를 바탕으로 구성한 연습입니다.' : 'AI-Hub 면접 사례를 참고해 구성한 예시입니다. 원문 그대로의 답변은 아닙니다.')
      : !script?.source ? '이전 연습 기록입니다. 생성 당시 출처 정보가 저장되어 있지 않습니다.'
      : script?.source === 'gpt' && !script?.commonPractice
        ? '직무 정보를 바탕으로 AI가 만든 예시입니다. AI-Hub 면접 말뭉치는 참조하지 않았습니다.'
        : '기본 연습용 예시입니다. 해당 직무의 실제 면접 답변은 아닙니다.';
    const refBtn = speaking
      ? `<button type="button" class="btn btn--ghost btn--tiny" data-action="tts" data-text="${escapeHtml(
          speaking
        )}">참고 발화 듣기</button>`
      : "";
    const otherLabel = profile?.situation === "현장" ? "다른 대본 보기" : "다른 질문 연습";
    return `
      ${practiceGoalHtml(goal)}
      ${jobNote}
      <p class="msg__label-inline"><strong>면접 질문</strong></p>
      <p>${escapeHtml(p.body || script?.question || "")}</p>
      ${
        speaking && !free
          ? `<p class="msg__label-inline"><strong>읽을 예시 답변</strong></p><p class="msg__script">${semanticScriptHtml(
              speaking,
              script?.semanticAnalysis, goal
            )}</p>`
          : `<p class="msg__note">질문에 대해 내 말로 답해 주세요. 아래 문장을 따라 읽을 필요는 없어요.</p>`
      }
      <p class="msg__actions">${refBtn}
        <button type="button" class="btn btn--ghost btn--tiny" data-action="next-script">다음 대본</button>
      </p>
      ${hypo}
      <details class="msg__note"><summary>예시 출처</summary><p>${sourceText}</p></details>`;
  }

  function syncJobHiddenFields() {
    const jobInput = document.getElementById("job");
    const jobIdHidden = document.getElementById("job-id");
    const hintHidden = document.getElementById("occupation-hint");
    if (jobIdHidden) jobIdHidden.value = "custom";
    const hint = profileForm.querySelector('input[name="corpusHint"]:checked');
    if (hintHidden) hintHidden.value = hint && hint.value !== "" ? hint.value : "";
    // Free-text job title stays the identity — corpus hint never replaces it
    return jobInput?.value.trim() || "";
  }

  async function loadOccupations() {
    const hintHost = document.getElementById("corpus-hint-options");
    let corpusHints = [];
    try {
      const res = await fetch("/api/occupations", fetchOpts);
      if (res.ok) {
        const data = await res.json();
        corpusHints = data.corpusSearchHints || [];
      }
    } catch {
      /* offline seed */
    }
    if (hintHost) {
      hintHost.innerHTML =
        `<label class="chip"><input type="radio" name="corpusHint" value="" checked /><span>선택 안함</span></label>` +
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
    lastChatDay = "";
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
          displayName: profile.displayName || "",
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
      profile = { ...profile, ...data.profile };
      if (profile.displayName) { try { localStorage.setItem("speechCoachDisplayName", profile.displayName); } catch {} }
      userId = data.userId;
      localStorage.setItem(USER_KEY, userId);
      currentScript = data.script; updatePinnedScript();
      frozenScript = data.script;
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
      const isRateLimited = /^session 429:/.test(msg);
      setStatus(
        isRateLimited
          ? "연습 시작 요청이 많습니다. 잠시 기다린 뒤 다시 시도해 주세요."
          : isConfig
          ? "서버 설정 오류입니다. 관리자에게 알려 주세요."
          : "서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요."
      );
      appendMessage(
        "ai",
        isRateLimited
          ? `<p>짧은 시간에 연습을 여러 번 시작해 잠시 제한되었어요. 잠시 기다린 뒤 새로고침해 주세요.</p>`
          : isConfig
          ? `<p>세션 서버 설정이 필요합니다. 새로고침 후에도 계속되면 관리자에게 알려 주세요.</p>`
          : `<p>백엔드에 연결하지 못했습니다. 새로고침 후에도 계속되면 관리자에게 알려 주세요.</p>`,
        "시스템"
      );
    }
  }

  function resetToOnboarding() {
    if (recording || pendingBlob || sending || changingScript) { setStatus('준비 중인 녹음과 분석을 마친 뒤 설정을 변경해 주세요.'); return; }
    stopRecording(true);
    stopTakePlayback();
    clearPending();
    chat.hidden = true;
    onboarding.hidden = false;
    setStatus("");
    // Navigation back to settings must retain the session and its accumulated recordings.
  }

  async function restartFromOpening() {
    if (recording || sending || changingScript) {
      setStatus('준비 중인 녹음과 분석을 마친 뒤 초기화해 주세요.');
      return;
    }
    if(!window.confirm('초기화 버튼을 누르셨습니다. 녹음하셨던 음성 데이터와 분석 기록이 삭제되고, 처음부터 다시 시작하시겠습니까?'))return;
    const button=document.getElementById('btn-profile-restart');
    button.disabled=true;
    try {
      const response=await fetch('/api/session/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmDelete:true})});
      const result=await response.json();
      if(!response.ok||!result.deleted)throw new Error(result.message||'초기화를 완료하지 못했습니다. 다시 시도해 주세요.');
    }catch(error){button.disabled=false;window.alert(error.message);return;}
    stopTakePlayback();
    clearPending();
    try {
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem('speechCoachDisplayName');
      localStorage.removeItem(`speechCoachSeenAxes:${userId}`);
      sessionStorage.removeItem('speechOpeningSeen');
    }catch{}
    const url = new URL(window.location.href);
    url.searchParams.set('opening', '1');
    url.searchParams.set('welcome', '1');
    url.hash = '';
    window.location.assign(url.href);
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
    if (sending || changingScript || !currentScript) {setStatus('다음 대본을 준비한 뒤 녹음해 주세요.');return;}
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
    frozenScript = currentScript;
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

  function listenerCard(result,takeId,coaching,comparison) {
    if(!result || ['disabled','skipped'].includes(result.status)) return '';
    if(result.status!=='valid') return '<p role="status">이번 목소리 인상을 확인하지 못했어요. 해당 녹음의 평가는 보류했어요.</p>';
    return `<section class="listener-card"><h3>이번 목소리가 주는 인상</h3><p class="msg__note">AI가 실제 음성을 듣고 기록한 인상이며 성격이나 능력 점수가 아니에요.</p>
      <p>${escapeHtml(result.takeSummary || '')}</p>
      <ul>${(result.keywords||[]).map(k=>`<li><strong>${escapeHtml(k.label)}</strong> · ${escapeHtml(k.observation)}<details><summary>들은 근거</summary>${(k.evidence||[]).map(e=>`<p>${escapeHtml(e.region)}${e.quote ? ` · “${escapeHtml(e.quote)}”` : ''}: ${escapeHtml(e.feature)}</p>`).join('')}</details></li>`).join('')}</ul>
      ${coaching ? `<h3>${coaching.targetImpression ? '내 목표와 연결한 연습' : '다음에 시도할 행동'}</h3>${coaching.targetImpression ? `<p>목표: ${escapeHtml(coaching.targetImpression)}</p>` : ''}<p>${escapeHtml((coaching.strengths||[]).join(' '))}</p><p>${escapeHtml((coaching.targetDifferences||[]).join(' '))}</p><p><strong>${escapeHtml(coaching.recommendedAction)}</strong></p>
      ${(coaching.evidenceReferences||[]).map(e=>`<p>${escapeHtml(e.quote)} ${e.span ? `<button type="button" class="btn" data-action="play-span" data-take="${escapeHtml(takeId)}" data-start="${e.span.start}" data-end="${e.span.end}">이 구간 듣기</button>` : `<button type="button" class="btn" data-action="play-full" data-take="${escapeHtml(takeId)}">전체 녹음 듣기</button>`}</p>`).join('')}` : ''}
      ${comparison ? `<details><summary>재녹음 인상 비교</summary><p>이전에 연습한 행동: ${escapeHtml(comparison.previousAction)}</p><p>이전: ${escapeHtml(comparison.previousSummary)}</p><p>이번: ${escapeHtml(comparison.currentSummary)}</p><p>${escapeHtml(comparison.note)}</p><button type="button" class="btn" data-action="play-takes" data-before="${escapeHtml(comparison.previousTakeId)}" data-take="${escapeHtml(takeId)}">두 녹음 이어 듣기</button></details>` : ''}</section>`;
  }

  function listenerProfileHtml(profile) {
    const data=profile.listenerProfile || {count:0,keywords:[]};
    const coach=profile.latestImpressionCoaching;
    return `<section class="listener-profile"><h2>내 목소리가 주는 인상</h2><p>${data.count ? `최근 유효 낭독 ${data.count}건 기준 · 최대 10건` : '대본을 읽고 보내면 목소리 인상을 확인할 수 있어요.'}</p>
      <p class="msg__note">비율은 AI가 해당 인상을 관찰한 녹음의 빈도예요. 인상 강도나 목표 달성률이 아니며, 한 녹음에 여러 인상이 함께 나타날 수 있어요.</p>
      <div class="impression-cloud" aria-label="인상 키워드와 관찰 비율">${data.keywords.map(k=>`<a href="#impression-${escapeHtml(k.id)}" data-action="impression-keyword" data-keyword="${escapeHtml(k.id)}" style="font-size:${(1+Math.min(1,k.ratio)*.8).toFixed(2)}rem">${escapeHtml(k.label)} ${k.percent}%</a>`).join('')}</div>
      <h3>누적 청취 소감</h3><p>${escapeHtml(data.summary?.text || (data.count ? '종합 소감을 준비하지 못했어요. 아래 회차별 청취 근거를 확인해 주세요.' : '첫 낭독의 분석을 기다리고 있어요.'))}</p>
      <div class="impression-evidence">${data.keywords.map(k=>`<details id="impression-${escapeHtml(k.id)}"><summary>${escapeHtml(k.label)} · ${k.count}/${k.denominator}건 (${k.percent}%)</summary><p>${k.needsReview?'새로 관찰된 표현이에요. 표준 어휘 검토 전에도 원래 의미를 보존해 표시해요.':'같은 의미로 검토한 표현을 하나로 묶은 관찰이에요.'}</p><ol>${k.evidence.map(e=>`<li><p>${escapeHtml(e.observation)}</p>${e.evidence.map(v=>`<p>${escapeHtml(v.region)} · ${escapeHtml(v.feature)}</p>`).join('')}${e.hasAudio?`<button type="button" class="btn" data-action="play-full" data-take="${escapeHtml(e.takeId)}">이 녹음 듣기</button>`:''}</li>`).join('')}</ol></details>`).join('')}</div>
      ${coach ? `<h3>내가 원하는 인상과 다음 연습</h3><p>${escapeHtml(coach.targetImpression || '목표 인상을 정하지 않았어요.')}</p><p>${escapeHtml(coach.strengths.join(' '))}</p><p>${escapeHtml(coach.recommendedAction)}</p><button type="button" class="btn" data-action="start-recommendation" data-recommendation="${escapeHtml(profile.recommendation?.id || '')}">새 대본으로 맞춤 연습</button>` : ''}</section>`;
  }

  function semanticScriptHtml(text,analysis,goal) {
    if(analysis?.status!=='valid') return scriptWithBreaksHtml(text,goal);
    // Old stored analyses can contain whole clauses and overlapping spans.
    const size = s => s.replace(/[^\p{L}\p{N}]/gu, "").length;
    const budget = Math.floor(size(text) * .35);
    const emphasis = [];
    let used = 0;
    const primary = goal?.id==="keyword_emphasis" ? goal.targets?.find(t=>t.role==="primary")?.surfaceText || "" : "";
    const matchesGoal = e => primary && (primary.includes(e.text) || e.text.includes(primary)) ? 1 : 0;
    const candidates=[...(analysis.emphasis || [])];
    const target=goal?.id==='keyword_emphasis' && goal.targets?.find(t=>t.role==='primary');
    const start=target && [...text.matchAll(/\S+/g)][target.index]?.index;
    if(Number.isInteger(start) && target.displayText && text.startsWith(target.displayText,start)
        && !candidates.some(e=>e.priority==='primary' && e.startIndex===start)) {
      candidates.unshift({priority:'primary',startIndex:start,endIndex:start+target.displayText.length,text:target.displayText,reason:'이번 연습의 목표 표현'});
    }
    const choices = candidates.filter(e=>
      e.priority==="primary" && Number.isInteger(e.startIndex) && Number.isInteger(e.endIndex) &&
      e.startIndex>=0 && e.startIndex<e.endIndex && e.endIndex<=text.length &&
      text.slice(e.startIndex,e.endIndex)===e.text && size(e.text)>0 &&
      e.text.trim().split(/\s+/).length<=2 && !/[.!?。！？,]/.test(e.text)
    ).sort((a,b)=>matchesGoal(b)-matchesGoal(a));
    for(const e of choices) {
      if (used+size(e.text)>budget) continue;
      if (emphasis.some(x=>e.startIndex<=x.endIndex && x.startIndex<=e.endIndex)) continue;
      emphasis.push(e);
      used+=size(e.text);
    }

    const pauses=(analysis.pauses||[]).filter(p=>['recommended','optional'].includes(p.recommendation));
    if(goal?.id==='meaningful_pause' && goal.phraseBoundary) {
      const edge=[...text.matchAll(/\S+/g)][goal.phraseBoundary.afterIndex]?.index;
      if(edge && !pauses.some(p=>text.slice(p.boundaryIndex).trimStart()===text.slice(edge)))
        pauses.push({boundaryIndex:edge,reason:'이번 연습의 쉼 위치'});
    }
    let html='',i=0;
    while(i<text.length) {
      const pause=pauses.find(p=>p.boundaryIndex===i);if(pause)html+=`<span class="semantic-pause" title="${escapeHtml(pause.reason)}"> V </span>`;
      const e=emphasis.find(e=>e.startIndex===i);
      if(e) {html+=`<span class="script-focus" title="${escapeHtml(e.reason)}">${escapeHtml(e.text)}</span>`;i=e.endIndex;}
      else {html+=escapeHtml(text[i]);i++;}
    }
    return html;
  }

  function axisReportHtml(report, name) {
    if (!report?.recordingCount || !report.axisReport?.length) return "";
    const heading = name ? name+"님의 다섯 가지 말하기 특징" : "다섯 가지 말하기 특징";
    return `<section class="feedback-card axis-report">
      <h2 class="feedback-card__title">${escapeHtml(heading)}</h2>
      <p class="msg__note">${report.recordingCount===10
        ? "최근 10건의 평균과 변화예요. 앞 5건과 뒤 5건을 비교했어요."
        : "현재 "+report.recordingCount+"건의 요약이에요. 10건이 모이면 앞뒤 변화도 알려드릴게요."}
      항목마다 확인할 수 있는 녹음만 반영했어요.</p>
      ${report.axisReport.map(card=>`<article>
        <h3>${escapeHtml(card.label)}</h3>
        ${card.listening ? `<p>${escapeHtml(card.listening)}</p>` : ""}
        <p>${escapeHtml(card.comment)}</p>
        ${card.trend ? `<p class="axis-change">${escapeHtml(card.trend)}</p>` : ""}
        <p class="msg__note">${escapeHtml(card.basis)}</p>
      </article>`).join("")}
      <p class="msg__note">대본 일치율은 전사와 원문의 대조 결과예요. 발음 정확도나 실력 점수가 아니에요. 대본과 녹음 환경에 따라 수치가 달라질 수 있어요.</p>
    </section>`;
  }

  function refreshProfile() {
    drawRadar(window.__speechAxes);
    const count = speakingProfile?.recordingCount || 0;
    const latest = speakingProfile?.updatedAt;
    document.getElementById('profile-window-note').textContent = `${speakingProfile?.basisLabel || '첫 연습 안내'} · ${count}/10건${latest ? ` · 최근 녹음 ${new Date(latest).toLocaleDateString('ko-KR')}` : ''}`;
    document.getElementById('axis-report').innerHTML = axisReportHtml(speakingProfile, profile?.displayName);
    profileContent.innerHTML = renderSpeakingProfile(speakingProfile);
  }

  function renderSpeakingProfile(profile) {
    if (!profile) {
      return `<p>아직 프로필을 만들 녹음이 없어요.</p>`;
    }
    const explanation = profile.explanation || {};
    const observation = explanation.observation || profile.observation || "";
    const nextAction = explanation.nextAction || profile.nextAction || "";
    const rec = profile.recommendation;
    const related = (profile.related || []).map(row => `<li><strong>${escapeHtml(new Date(row.createdAt).toLocaleString('ko-KR'))}</strong>
      <p>${escapeHtml(row.question || '')}</p><p>${escapeHtml(row.goal)} · ${row.observed ? '반복 관찰에 해당' : '비교 대상 기록'}</p>
      ${row.hasAudio ? `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(row.id)}">이 녹음 듣기</button>` : '<span>녹음 원본 없음 · 기록만 확인 가능</span>'}
      ${row.hasAudio && row.spans?.length ? `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-span" data-take="${escapeHtml(row.id)}" data-start="${row.spans[0].start}" data-end="${row.spans[0].end}">관련 구간 듣기</button>` : ''}</li>`).join('');
    const recommendationHtml = rec ? `<section class="practice-recommendation"><p class="feedback-card__kicker">지금 가장 추천하는 연습</p>
      <h3>${escapeHtml(rec.title)}</h3><p>${escapeHtml(rec.reason)}</p><p>${escapeHtml(rec.purpose)}</p>
      <p class="feedback-card__next">${escapeHtml(rec.instruction)}</p>
      <button type="button" class="btn" data-action="start-recommendation" data-recommendation="${escapeHtml(rec.id)}">새 대본으로 맞춤 연습</button>
      <details><summary>추천 근거 ${rec.eligibleCount}건 보기</summary><p>${escapeHtml(rec.limitation)}</p>
      <p>비교 대상 ${rec.eligibleCount}건 · 반복 관찰에 해당 ${rec.observedCount}건</p><ul class="profile-evidence">${related || '<li>아직 비교 가능한 기록이 없어 기본 연습을 안내해요.</li>'}</ul></details></section>` : '';
    const listens = (profile.listenTakeIds || [])
      .map(
        (id) =>
          `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(
            id
          )}">근거 녹음 듣기</button>`
      )
      .join("");
    const items = (profile.items || []).map(item =>
      `<li><strong>${escapeHtml(item.label)}</strong> ${escapeHtml(item.basis || "")}</li>`
    ).join("");
    return `
      ${listenerProfileHtml(profile)}
      <section class="feedback-card speaking-profile">
        <h2 class="feedback-card__title">추천 연습과 녹음 기록</h2>
        ${profile.analysisBlocker ? `<p class="profile-analysis-blocker" role="status">${escapeHtml(profile.analysisBlocker)} 해당 녹음은 다섯 항목 모두에 반영하지 않았어요.</p>` : ''}
        <p class="msg__note">${escapeHtml(profile.scopeNote || "")}</p>
        <p class="feedback-card__kicker">${escapeHtml(profile.basisLabel || "")}</p>
        ${profile.maintain ? `<p class="feedback-card__kicker">유지하면 좋은 점</p><p>${escapeHtml(profile.maintain)}</p>` : ''}
        ${recommendationHtml}
        <p class="feedback-card__kicker">${escapeHtml(profile.observationScope || "관찰한 점")}</p>
        <p class="feedback-card__observe">${escapeHtml(observation)}</p>
        ${
          listens
            ? `<p class="feedback-card__kicker">근거 녹음 듣기</p><p class="msg__actions">${listens}</p>`
            : ""
        }
        <p class="feedback-card__kicker">다음 연습</p>
        <p class="feedback-card__next">${escapeHtml(nextAction)}</p>
        <ul class="profile-items">${items}</ul>
        <details class="profile-history"><summary>프로필에 반영된 녹음 ${profile.recordingCount || 0}건</summary>
          <p>최근 유효 녹음 최대 10건을 사용해요. 실패·모의 분석·중복 파일은 제외하고, 새 녹음이 들어오면 갱신해요.</p>
          <ol>${(profile.records || []).map(row=>`<li><p>${escapeHtml(new Date(row.createdAt).toLocaleString('ko-KR'))}</p><p>${escapeHtml(row.question || '말하기 연습')}</p>${row.hasAudio ? `<button class="btn" type="button" data-action="play-full" data-take="${escapeHtml(row.id)}">녹음 듣기</button>` : '<span>녹음 원본 없음</span>'}<button type="button" class="btn" data-action="delete-take" data-take="${escapeHtml(row.id)}">녹음 삭제</button></li>`).join('') || '<li>첫 녹음을 마치면 여기에 기록이 표시돼요.</li>'}</ol></details>
      </section>
      <section class="profile-measurements" aria-labelledby="measurement-title">
        <h2 id="measurement-title">음성 측정 상세</h2>
        <p><strong>음성 분석: ElevenLabs 전사 · Praat 음향 측정 · GPT 통합 코칭</strong></p><p>목소리 인상 기능을 켠 경우 Gemini가 녹음을 직접 듣고 분석해요. 청취 인상과 음향 측정값은 서로 구분해요.</p><p>발음 항목은 전사와 녹음의 대조를 돕는 참고 분석이며, 개별 음소의 정확도 점수를 제공하지 않아요.</p>
        <p>최근 녹음 최대 10건의 측정값과 처리 상태예요. 중단된 녹음은 모든 축·진단·코칭에서 제외하며, 아래 수치는 점검용으로만 보존해요.</p>
        <p>음높이·강도·쉼은 각각의 관찰값이며 좋은 말하기의 점수가 아니에요. 휴대폰의 녹음 거리와 자동 음량 조절이 강도에 영향을 줍니다. 보정하지 않은 dB는 실제 음압 수준으로 해석하지 않아요.</p>
        ${(profile.measurementDetails || []).map(row => `<article><h3>${escapeHtml(new Date(row.createdAt).toLocaleString('ko-KR'))}</h3>
          <p><strong>${escapeHtml(row.status)}</strong></p>${row.failure ? `<p>${escapeHtml(row.failure)}</p>` : ''}
          <p>${(row.stages || []).map(stage => `${escapeHtml(stage.label)}: ${escapeHtml(stage.status)}`).join(' · ')}</p>
          ${row.transcript ? `<p><strong>제시 대본</strong> ${escapeHtml(row.script || '자유 답변')}</p><p><strong>실제 전사 · 음성 인식 오류 가능</strong> ${escapeHtml(row.transcript)}</p>` : ''}
          ${row.comparison ? `<p>${escapeHtml(row.comparison.summary)}</p>` : ''}
          <dl>${row.rows.map(metric => `<dt>${escapeHtml(metric.label)}</dt><dd>${escapeHtml(Number(metric.value.toFixed(3)).toLocaleString('ko-KR'))} ${escapeHtml(metric.unit)}${metric.method ? `<br><small>${escapeHtml(metric.method)}</small>` : ''}</dd>`).join('')}</dl>
          ${row.rows.length ? '' : '<p>이 녹음에는 보존된 수치가 없어요. 이전 실패 기록에는 측정값이 저장되지 않았을 수 있어요.</p>'}</article>`).join('') || '<p>아직 측정 기록이 없어요. 녹음을 분석하면 여기에 결과와 중단 지점을 표시해요.</p>'}
      </section>
    `;
  }

  let profileTurning = false;
  const profileTurnSound = new Audio('/audio/slidecard04.mp3');
  profileTurnSound.preload = 'auto';
  async function turnProfileCard(from, to, showProfile) {
    if (profileTurning) return false;
    profileTurning = true;
    profileTurnSound.currentTime = 0;
    profileTurnSound.play().catch(() => {});
    const frame = (degrees, scale) => ({ transform: `perspective(1400px) rotateY(${degrees}deg) scale(${scale})` });
    document.body.classList.add('profile-turning');
    from.inert = true;
    to.inert = true;
    try {
      if (from.animate) await from.animate([frame(0, 1), frame(90, .94)], {duration: 210, easing: 'ease-in', fill: 'forwards'}).finished;
      from.hidden = true;
      to.hidden = false;
      document.body.classList.toggle('profile-open', showProfile);
      // 90 degrees out + 270 degrees in: one full card revolution in either direction.
      if (to.animate) await to.animate([frame(-270, .94), frame(-180, .91), frame(-90, .94), frame(0, 1)], {duration: 630, easing: 'ease-out'}).finished;
    } catch { /* A cancelled animation must never trap navigation. */ }
    finally {
      from.getAnimations?.().forEach(animation => animation.cancel());
      from.hidden = true;
      to.hidden = false;
      from.inert = false;
      to.inert = false;
      document.body.classList.toggle('profile-open', showProfile);
      document.body.classList.remove('profile-turning');
      profileTurning = false;
    }
    return true;
  }

  async function showSpeakingProfile() {
    if (profileTurning || !profileScreen.hidden) return;
    if(recording || sending || changingScript) { setStatus('녹음과 분석을 마친 뒤 프로필을 열어 주세요.'); return; }
    if(!speakingProfile) { setStatus('프로필을 불러오는 중이에요. 잠시 후 다시 눌러 주세요.'); return; }
    stopTakePlayback();
    profileReturnFocus = document.activeElement;
    document.getElementById('profile-axis-detail').textContent = '항목을 누르면 관찰 기준과 근거를 볼 수 있어요. 차트는 유효 녹음 10건마다 갱신돼요.';
    document.getElementById("speaking-profile-title").textContent = profile?.displayName ? `${profile.displayName} 님의 말하기 프로필` : "내 말하기 프로필";
    refreshProfile();
    axesSummary.classList.remove('has-new-axes');
    const axes = window.__speechAxes;
    if (axes) {
      drawRadar(axes);
      try { localStorage.setItem(`speechCoachSeenAxes:${userId}`, JSON.stringify(AXIS_ORDER.filter(id=>axes.axes?.[id]?.unlocked))); } catch {}
      fetch('/api/axes/ack',{...fetchOpts,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId})}).catch(()=>{});
    }
    await turnProfileCard(chat, profileScreen, true);
    document.getElementById('speaking-profile-title').focus({preventScroll:true});
  }

  async function closeSpeakingProfile() {
    if (profileTurning || profileScreen.hidden) return;
    stopTakePlayback();
    await turnProfileCard(profileScreen, chat, false);
    if(profileReturnFocus?.isConnected) profileReturnFocus.focus({preventScroll:true});
  }

  async function startRecommendation(recommendationId, automatic=false) {
    if(changingScript) return;
    if (recording || pendingBlob || sending) { setStatus('준비 중인 녹음을 먼저 보내거나 취소한 뒤 추천 연습을 시작해 주세요.'); return; }
    changingScript=true;
    try {
      const res = await fetch('/api/scripts/recommended', { ...fetchOpts, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recommendationId }) });
      if (!automatic && res.status === 409) { setStatus('새 기록에 맞춰 추천이 바뀌었어요. 최신 프로필에서 다시 선택해 주세요.'); showSpeakingProfile(); return; }
      if (!res.ok) throw new Error('recommendation');
      const data = await res.json();
      if (recording || pendingBlob || sending) return;
      currentScript = data.script; updatePinnedScript();
      frozenScript = data.script;
      if (!profileScreen.hidden) closeSpeakingProfile();
      appendMessage('ai', scriptPromptHtml(data.script, data.prompt), 'AI 코치 · 추천 연습');
      setStatus('새 대본과 연습 목표가 준비됐어요.');
      return true;
    } catch { setStatus('추천 연습을 불러오지 못했어요. 다음 대본을 눌러 주세요.'); return false; }
    finally { changingScript=false; }
  }

  function renderFeedbackCard(data) {
    const takeId = data.takeId;
    if (data.audio?.fullUrl) takeAudio.set(takeId, data.audio.fullUrl);
    const fb = data.feedback || {};
    const notes = (fb.notes || [])
      .map((n) => `<p class="msg__note">${escapeHtml(n)}</p>`)
      .join("");
    const observed = (fb.observations || [])
      .map((line) => `<p class="feedback-card__observe">${escapeHtml(line)}</p>`)
      .join("");
    const canPlayFull = Boolean(data.audio?.fullUrl);
    const listenBits = [];
    if (canPlayFull) {
      listenBits.push(
        `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(
          takeId
        )}">전체 녹음 듣기</button>`
      );
    }
    for (const item of canPlayFull ? fb.listens || [] : []) {
      if (item.kind === "pause" && validListenSpan(item.start, item.end)) {
        listenBits.push(
          `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-span" data-take="${escapeHtml(
            takeId
          )}" data-start="${escapeHtml(String(item.start))}" data-end="${escapeHtml(
            String(item.end)
          )}">${escapeHtml(item.label || "잠깐 멈춘 부분 듣기")}</button>`
        );
      } else if (item.kind === "words" && Array.isArray(item.spans) && item.spans.length >= 2) {
        const spans = item.spans.slice(0, 2);
        if (spans.every((span) => span && validListenSpan(span.start, span.end) && span.surface)) {
          listenBits.push(
            `<button type="button" class="btn btn--ghost btn--tiny" data-action="play-pair" data-take="${escapeHtml(
              takeId
            )}" data-spans="${escapeHtml(JSON.stringify(spans.map((span) => ({
              start: span.start,
              end: span.end,
            }))))}">${escapeHtml(item.label || pairListenLabel(spans[0].surface, spans[1].surface))}</button>`
          );
        }
      }
    }
    const details = (fb.details || [])
      .map(
        (d) =>
          `<p class="msg__note"><strong>${escapeHtml(d.label)}</strong> ${escapeHtml(d.text || "")}</p>`
      )
      .join("");

    return `
      <section class="feedback-card">
        <p class="feedback-card__kicker">말하기 피드백</p>
        <p class="feedback-card__title">${escapeHtml(fb.title || "이번 연습")}</p>
        ${
          fb.goalWord
            ? `<p class="feedback-card__goal-word">목표 단어: ${escapeHtml(fb.goalWord)}</p>`
            : ""
        }
        ${notes}
        ${listenerCard(fb.listenerImpression,takeId,fb.impressionCoaching,fb.impressionComparison)}
        ${fb.textComparison?.status === 'different' ? `<p class="msg__note">${escapeHtml(fb.textComparison.summary)}</p><ul>${fb.textComparison.edits.slice(0,12).map(edit=>`<li>${escapeHtml(edit.script || '(대본에 없음)')} → ${escapeHtml(edit.transcript || '(전사에서 확인 안 됨)')}</li>`).join('')}</ul>` : ''}
        ${fb.coachingText ? `<section class="coach-interpretation"><p class="feedback-card__kicker">이번 말하기 코칭</p>${fb.coachingText.split(/\n+/).filter(Boolean).map(line=>`<p>${escapeHtml(line)}</p>`).join('')}</section>` : ''}
        ${
          observed
            ? `<p class="feedback-card__kicker">이번에 관찰한 점</p>${observed}`
            : ""
        }
        ${
          fb.whyItMatters && !fb.coachingText
            ? `<p class="feedback-card__kicker">이 연습에서 중요한 이유</p><p class="feedback-card__why">${escapeHtml(
                fb.whyItMatters
              )}</p>`
            : ""
        }
        ${
          fb.pronunciation?.text
            ? `<p class="feedback-card__pronounce">${escapeHtml(fb.pronunciation.text)}</p>`
            : ""
        }
        ${!fb.coachingText ? `<p class="feedback-card__kicker">다음 연습</p><p class="feedback-card__next">${escapeHtml(data.speakingProfile?.recommendation?.instruction || fb.nextAction || "다음 연습을 이어가 보세요.")}</p>` : ''}
        ${fb.comparison?.previousTakeId ? `<section class="practice-comparison"><p class="feedback-card__kicker">이전 녹음과 이번 녹음</p>
          <p>${escapeHtml(fb.comparison.available ? fb.comparison.changes.join(' ') : '비교에 필요한 근거가 부족해 변화를 판단하지 않았어요.')}</p>
          <p class="msg__actions">
          ${fb.comparison.previousHasAudio ? `<button class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(fb.comparison.previousTakeId)}">이전 녹음 듣기</button>` : '<span>이전 녹음 원본 없음</span>'}
          ${canPlayFull ? `<button class="btn btn--ghost btn--tiny" data-action="play-full" data-take="${escapeHtml(takeId)}">이번 녹음 듣기</button>` : ''}
          ${fb.comparison.previousHasAudio && canPlayFull ? `<button class="btn btn--ghost btn--tiny" data-action="play-takes" data-before="${escapeHtml(fb.comparison.previousTakeId)}" data-take="${escapeHtml(takeId)}">두 녹음 이어 듣기</button>` : ''}
          ${fb.comparison.previousHasAudio && canPlayFull && fb.comparison.previousSpans?.length && fb.comparison.currentSpans?.length ? `<button class="btn btn--ghost btn--tiny" data-action="play-take-segments" data-before="${escapeHtml(fb.comparison.previousTakeId)}" data-take="${escapeHtml(takeId)}" data-before-spans="${escapeHtml(JSON.stringify(fb.comparison.previousSpans))}" data-current-spans="${escapeHtml(JSON.stringify(fb.comparison.currentSpans))}">두 목표 구간 이어 듣기</button>` : ''}
          <button class="btn btn--ghost btn--tiny" data-action="stop-audio">재생 정지</button></p></section>` : ''}
        ${
          fb.listenFor
            ? `<p class="feedback-card__kicker">비교할 때 들을 점</p><p class="feedback-card__listen">${escapeHtml(
                fb.listenFor
              )}</p>`
            : ""
        }
        ${
          canPlayFull
            ? ""
            : `<p class="msg__note">이 회차의 녹음 파일이 남아 있지 않아 다시 들을 수 없어요.</p>`
        }
        ${
          listenBits.length
            ? `<p class="msg__actions">${listenBits.join("")}</p>`
            : ""
        }
        ${
          fb.showDetails
            ? `<details class="feedback-card__details"><summary>내가 말한 내용 보기</summary>${fb.when ? `<p class="msg__note">녹음 시간 ${escapeHtml(fb.when)}</p>` : ''}${details}</details>`
            : ""
        }
        <p class="msg__actions">
          <button type="button" class="btn btn--ghost btn--tiny" data-action="replay-script" data-take="${escapeHtml(
            takeId
          )}">${escapeHtml(fb.replayLabel || "같은 문장 다시 연습")}</button>
          <button type="button" class="btn btn--ghost btn--tiny" data-action="next-script">${escapeHtml(
            data.situation === "현장" || profile?.situation === "현장" ? "다른 대본 보기" : "다른 질문 연습"
          )}</button>
          <button type="button" class="btn btn--ghost btn--tiny" data-action="open-profile">내 말하기 프로필</button>
        </p>
      </section>
    `;
  }

  async function loadHistoryIntoChat() {
    if (!userId) return;
    try {
      const res = await fetch(`/api/history/${encodeURIComponent(userId)}`, fetchOpts);
      if (!res.ok) return;
      const hist = await res.json();
      renderAxes(hist.axes);
      speakingProfile = hist.speakingProfile || speakingProfile;
      const takes = Array.isArray(hist.takes) ? hist.takes : [];
      const scripts = Array.isArray(hist.scripts) ? hist.scripts : [];
      const events = scripts.filter(script => script.id !== currentScript?.id)
        .map(script => ({kind:'script',time:script.issuedAt,script}));
      const knownScripts = new Set(scripts.map(script=>script.id));
      for (const t of takes) {
        if (t.hasAudio) takeAudio.set(t.id, `/api/takes/${userId}/${t.id}/audio`);
        if (t.scriptText && !knownScripts.has(t.scriptId || t.id)) {
          knownScripts.add(t.scriptId || t.id);
          events.push({kind:'script',time:t.sentAt || t.createdAt,script:{id:t.scriptId || t.id,
            mode:t.practiceMode,question:t.question,answer:t.scriptText,practiceGoal:t.practiceGoal}});
        }
        if (t.sentAt) events.push({kind:'sent',time:t.sentAt,t});
        events.push({kind:'feedback',time:t.repliedAt || t.createdAt,t});
      }
      events.sort((a,b)=>(Date.parse(a.time)||0)-(Date.parse(b.time)||0));
      for (const event of events) {
        const t = event.t;
        if (event.kind === 'script') {
          appendMessage('ai',scriptPromptHtml(event.script), 'AI 코치 · 연습',null,event.time);
        } else if (event.kind === 'sent') {
          appendMessage('user',t.hasAudio
            ? `<p>음성 메시지</p><audio controls preload="none" src="/api/takes/${encodeURIComponent(userId)}/${encodeURIComponent(t.id)}/audio"></audio>`
            : '<p>보낸 녹음</p><p class="msg__note">녹음 원본이 남아 있지 않아요.</p>', '나',t.id,event.time);
        } else if (t.pipelineError) {
          appendMessage('ai',`<p>${escapeHtml(t.pipelineError.message)}</p>`, '시스템 안내',t.id,event.time);
        } else {
          appendMessage('ai',renderFeedbackCard({...t,takeId:t.id,
            audio:t.hasAudio ? {takeId:t.id,fullUrl:`/api/takes/${userId}/${t.id}/audio`} : null}),
            '지난 연습',t.id,event.time);
        }
      }
      // Habit summary stays stored. The history screen uses practice feedback, not raw habit codes.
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
          data.message || '서버에서 재분석을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.',
          false
        );
        appendMessage(
          "ai",
          `<p>${escapeHtml(data.message || '서버에서 재분석을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.')}</p>`,
          "시스템 안내"
        );
        return;
      }
      if (data.audio?.fullUrl) takeAudio.set(takeId, data.audio.fullUrl);
      renderAxes(data.axes);
      if (data.speakingProfile) speakingProfile = data.speakingProfile;
      appendMessage(
        "ai",
        renderFeedbackCard(data),
        "다시 확인한 연습",
        takeId,
        data.repliedAt || new Date().toISOString()
      );
      setStatus("재분석 완료");
    } catch (err) {
      setStatus("재분석 네트워크 오류");
    } finally {
      sending = false;
    }
  }

  let playGeneration = 0;
  let activeAudio = null;
  const playbackWaiters = new Set();

  function validListenSpan(start, end) {
    const from = Number(start);
    const to = Number(end);
    return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from;
  }

  function pairListenLabel(first, second) {
    const left = String(first || "").trim();
    const right = String(second || "").trim();
    if (!left || !right) return "";
    const last = [...left].pop() || "";
    const code = last.charCodeAt(0);
    const batchim = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 !== 0 : false;
    return `‘${left}’${batchim ? "과" : "와"} ‘${right}’ 이어 듣기`;
  }

  function takeAudioUrl(takeId) {
    if (!takeId) return "";
    if (takeAudio.has(takeId)) return takeAudio.get(takeId) || "";
    if (!userId) return "";
    return `/api/takes/${encodeURIComponent(userId)}/${encodeURIComponent(takeId)}/audio`;
  }

  function stopTakePlayback() {
    playGeneration += 1;
    for (const cancel of [...playbackWaiters]) cancel();
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.removeAttribute("src");
      activeAudio.load();
      activeAudio = null;
    }
  }

  function pauseOtherAudio(except) {
    messagesEl.querySelectorAll("audio").forEach((node) => {
      if (node !== except) node.pause();
    });
  }

  function waitForMetadata(audio) {
    if (audio.readyState >= 1) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const ok = () => {
        cleanup();
        resolve();
      };
      const bad = () => {
        cleanup();
        reject(new Error("audio"));
      };
      const cleanup = () => {
        audio.removeEventListener("loadedmetadata", ok);
        audio.removeEventListener("error", bad);
        playbackWaiters.delete(bad);
      };
      playbackWaiters.add(bad);
      audio.addEventListener("loadedmetadata", ok);
      audio.addEventListener("error", bad);
    });
  }

  async function originalAudioAvailable(url) {
    if (!url) return false;
    try {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) return false;
      const type = String(res.headers.get("content-type") || "");
      const buf = await res.arrayBuffer();
      return buf.byteLength > 44 && type.includes("audio");
    } catch {
      return false;
    }
  }

  function waitUntil(audio, end, generation) {
    return new Promise((resolve) => {
      const done = () => {
        audio.removeEventListener("timeupdate", onTime);
        audio.removeEventListener("ended", onTime);
        audio.removeEventListener('error', done);
        playbackWaiters.delete(done);
        resolve();
      };
      playbackWaiters.add(done);
      audio.addEventListener('error', done);
      const onTime = () => {
        if (generation !== playGeneration || audio.ended || audio.currentTime >= end - 0.02) {
          audio.pause();
          done();
        }
      };
      audio.addEventListener("timeupdate", onTime);
      audio.addEventListener("ended", onTime);
    });
  }

  async function playTakeSpans(takeId, spans, { full = false, continuation = false } = {}) {
    if (!continuation) stopTakePlayback();
    pauseOtherAudio(null);
    const generation = playGeneration;
    const url = takeAudioUrl(takeId);
    setStatus('근거 녹음을 불러오는 중…');
    if (!url) {
      setStatus("이 회차의 녹음 파일이 남아 있지 않아 다시 들을 수 없어요.");
      return;
    }
    const audio = new Audio();
    audio.preload = "auto";
    activeAudio = audio;
    audio.src = url;
    try {
      await waitForMetadata(audio);
      if (generation !== playGeneration) return;
      const duration = Number(audio.duration);
      const queue = full
        ? [{ start: 0, end: Number.isFinite(duration) && duration > 0 ? duration : Infinity }]
        : spans;
      if (!full && (!queue.length || queue.some((span) => !validListenSpan(span.start, span.end)))) {
        throw new Error("span");
      }
      for (const span of queue) {
        if (generation !== playGeneration) return;
        let start = Math.max(0, Number(span.start) || 0);
        let end = Number(span.end);
        if (Number.isFinite(duration) && duration > 0) {
          if (start >= duration) throw new Error("span");
          start = Math.min(start, duration);
          if (!Number.isFinite(end) || end > duration) end = duration;
        }
        if (!full && !(end > start)) throw new Error("span");
        audio.currentTime = start;
        await audio.play();
        if (generation !== playGeneration) return;
        await waitUntil(audio, end, generation);
        if (audio.error) throw new Error('audio');
      }
      if (generation === playGeneration) setStatus(full ? "전체 녹음 재생" : "구간 재생");
      return generation === playGeneration;
    } catch {
      if (generation !== playGeneration) return;
      const originalOk = await originalAudioAvailable(url);
      if (!originalOk) {
        setStatus("이 회차의 녹음을 재생하지 못했어요.");
        return;
      }
      setStatus(
        full
          ? "이 회차의 녹음을 재생하지 못했어요."
          : "이 구간을 재생하지 못했어요. 전체 녹음으로 들어보세요."
      );
    }
  }

  async function playTakePair(before, current, beforeSpans = [], currentSpans = []) {
    stopTakePlayback();
    const generation = playGeneration;
    if (await playTakeSpans(before, beforeSpans, { full: !beforeSpans.length, continuation: true }) && generation === playGeneration) {
      await playTakeSpans(current, currentSpans, { full: !currentSpans.length, continuation: true });
    }
  }

  async function sendPending() {
    if (!pendingBlob || !profile || !userId || sending) return;
    if (recording) stopRecording(false);

    const blob = pendingBlob;
    const localUrl = URL.createObjectURL(blob);
    const takeScript = frozenScript || currentScript;
    let advance=false;
    let recommendationId=null;
    clearPending();
    sending = true;
    btnSend.disabled = true;
    setStatus("분석 중… WAV → STT → 측정 → 코칭");

    if (draftBubble) {
      draftBubble.remove();
      draftBubble = null;
    }

    const sentAt = new Date().toISOString();
    appendMessage(
      "user",
      `<p>음성 메시지</p><audio controls preload="metadata" src="${localUrl}"></audio>`,
      "나",
      null,
      sentAt
    );

    const pendingAi = appendMessage(
      "ai",
      `<p class="msg__pending">듣고 분석하는 중이에요…</p>`,
      "AI 코치",
      null,
      sentAt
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
      form.append("script", takeScript?.answer || takeScript?.scriptText || "");
      form.append("scriptText", takeScript?.answer || "");
      form.append("scriptId", takeScript?.id || "");
      form.append("question", takeScript?.question || "");
      if (takeScript?.practiceGoal) {
        form.append("practiceGoal", JSON.stringify(takeScript.practiceGoal));
      }
      if (takeScript?.replayOfTakeId) {
        form.append("replayOfTakeId", takeScript.replayOfTakeId);
      }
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
      if (takeScript?.searchSource) {
        form.append("searchSource", JSON.stringify(takeScript.searchSource));
      }
      if (takeScript?.generationSource) {
        form.append("generationSource", takeScript.generationSource);
      }
      if (takeScript?.corpus === "aihub:71592" && takeScript?.searchSource?.caseId) {
        form.append("corpus", "aihub:71592");
        form.append("aihubCaseId", takeScript.aihubCaseId || takeScript.searchSource.caseId);
      }

      const res = await fetch("/api/analyze", {
        ...fetchOpts,
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        if (errBody.code==='practice_limit') {
          pendingAi.querySelector('.msg__body').textContent=errBody.message;
          currentScript=frozenScript=null;updatePinnedScript();
          advance=true;
        } else {
          if (speakingProfile && errBody.measurementDetails) speakingProfile = {...speakingProfile, measurementDetails:errBody.measurementDetails, analysisBlocker:errBody.message};
          throw new Error(errBody.message || "서버에서 음성 분석을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
      } else {
        const data = await res.json();
        setModeBadge(data.providers);
        if (data.speakingProfile) speakingProfile = data.speakingProfile;
        renderAxes(data.axes);

        pendingAi.dataset.takeId = data.takeId;
        pendingAi.querySelector(".msg__body").innerHTML = renderFeedbackCard(data);
        setMessageTime(pendingAi, "ai", "이번 연습 피드백", data.repliedAt || new Date().toISOString());
        const userBubble = pendingAi.previousElementSibling;
        if (userBubble?.classList.contains("msg--user") && data.sentAt) {
          setMessageTime(userBubble, "user", "나", data.sentAt);
        }
        if (!data.reused) {
          advance=true;
          recommendationId=data.speakingProfile?.recommendation?.id;
          currentScript=frozenScript=null;
          updatePinnedScript();
          setStatus('피드백이 도착했어요. 다음 연습을 준비하고 있어요.');
        } else setStatus('이미 분석한 녹음이에요. 기존 결과를 불러왔어요.');
      }
    } catch (err) {
      console.warn(err);
      pendingAi.querySelector(".msg__body").innerHTML = `
        <p>${escapeHtml(err.message && !/fetch|network|failed to/i.test(err.message) ? err.message : '서버에 연결하지 못했습니다. 평가를 중단했으니 잠시 후 다시 시도해 주세요.')}</p>`;
      setMessageTime(pendingAi, 'ai', '시스템 안내', new Date().toISOString());
      setStatus("분석 실패");
    } finally {
      sending = false;
      btnSend.disabled = !pendingBlob;
      scrollToBottom();
    }
    if(advance) {
      const ready=recommendationId && await startRecommendation(recommendationId,true);
      if(!ready) await fetchNextScript();
    }
  }

  async function replayTakeScript(takeId) {
    if (!userId || !takeId || changingScript || recording || sending || pendingBlob) return;
    changingScript=true;
    try {
      const res = await fetch("/api/scripts/replay", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ takeId }),
      });
      if (res.status===409) {
        changingScript=false;
        setStatus('이 대본은 두 번 연습했어요. 새 대본으로 넘어갈게요.');
        return await fetchNextScript();
      }
      if (!res.ok) throw new Error("replay failed");
      const data = await res.json();
      currentScript = data.script; updatePinnedScript();
      if (!pendingBlob && !recording) frozenScript = data.script;
      const label =
        data.script?.mode === "free" || profile?.practiceMode === "free"
          ? "AI 코치 · 같은 질문"
          : "AI 코치 · 같은 문장";
      appendMessage("ai", scriptPromptHtml(data.script, data.prompt), label);
    } catch {
      setStatus("같은 연습을 다시 불러오지 못했습니다.");
    } finally { changingScript=false; }
  }

  async function fetchNextScript() {
    if (!userId || !profile || changingScript || recording || sending || pendingBlob) return;
    changingScript=true;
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
      currentScript = data.script; updatePinnedScript();
      if (!pendingBlob && !recording) frozenScript = data.script;
      appendMessage("ai", scriptPromptHtml(data.script, data.prompt), "AI 코치 · 연습");
      setStatus("새 대본으로 연습해 보세요.");
    } catch (err) {
      setStatus("피드백은 유지돼요. 다음 대본을 눌러 다시 시도해 주세요.");
    } finally { changingScript=false; }
  }

  async function playTts(text) {
    stopTakePlayback();
    pauseOtherAudio(null);
    const generation = playGeneration;
    setStatus("예시 음성 요청 중…");
    try {
      const res = await fetch("/api/tts", {
        ...fetchOpts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.message || data.reason || "예시 음성 준비 중");
        return;
      }
      const audio = new Audio(data.url);
      if (generation !== playGeneration) return;
      activeAudio = audio;
      await audio.play();
      setStatus("예시 음성 재생");
    } catch {
      setStatus("예시 음성 준비 중");
    }
  }

  document.addEventListener("click", async (e) => {
    if (!e.target.closest('#messages, #speaking-profile-screen')) return;
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    if(action==='impression-keyword') {
      e.preventDefault();const detail=document.getElementById(`impression-${btn.dataset.keyword}`);
      if(detail){detail.open=true;detail.scrollIntoView({block:'nearest'});detail.querySelector('summary')?.focus();}return;
    }
    if(action==='delete-take') {
      if(recording||sending||pendingBlob){setStatus('녹음과 전송을 마친 뒤 삭제해 주세요.');return;}
      if(!window.confirm('이 녹음과 연결된 분석을 삭제할까요? 삭제한 녹음은 복구할 수 없습니다.'))return;
      fetch(`/api/takes/${encodeURIComponent(userId)}/${encodeURIComponent(btn.dataset.take)}`,{...fetchOpts,method:'DELETE'}).then(async r=>{
        if(!r.ok)throw new Error('delete');
        stopTakePlayback();await loadHistoryIntoChat();refreshProfile();
      }).catch(()=>setStatus('삭제를 완료하지 못했어요. 잠시 후 다시 확인해 주세요.'));return;
    }
    if (action === "next-script") fetchNextScript();
    if (action === 'start-recommendation') startRecommendation(btn.getAttribute('data-recommendation'));
    if (action === 'play-takes') playTakePair(btn.getAttribute('data-before'), btn.getAttribute('data-take'));
    if (action === 'play-take-segments') {
      try { playTakePair(btn.getAttribute('data-before'), btn.getAttribute('data-take'), JSON.parse(btn.getAttribute('data-before-spans')), JSON.parse(btn.getAttribute('data-current-spans'))); }
      catch { setStatus('비교할 구간을 불러오지 못했어요.'); }
    }
    if (action === 'stop-audio') stopTakePlayback();
    if (action === "replay-script") replayTakeScript(btn.getAttribute("data-take"));
    if (action === "tts") playTts(btn.getAttribute("data-text") || "");
    if (action === "play-full") {
      playTakeSpans(btn.getAttribute("data-take"), [], { full: true });
    }
    if (action === "open-profile") showSpeakingProfile();
    if (action === "reanalyze") {
      reanalyzeTake(btn.getAttribute("data-take"));
    }
    if (action === "play-span") {
      playTakeSpans(btn.getAttribute("data-take"), [
        {
          start: btn.getAttribute("data-start"),
          end: btn.getAttribute("data-end"),
        },
      ]);
    }
    if (action === "play-pair") {
      let spans = [];
      try {
        spans = JSON.parse(btn.getAttribute("data-spans") || "[]");
      } catch {
        spans = [];
      }
      playTakeSpans(btn.getAttribute("data-take"), spans);
    }
  });

  messagesEl.addEventListener(
    "play",
    (e) => {
      if (!(e.target instanceof HTMLAudioElement)) return;
      if (e.target !== activeAudio) stopTakePlayback();
      pauseOtherAudio(e.target);
    },
    true
  );

  axisList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-axis]");
    if (!btn) return;
    const id = btn.getAttribute("data-axis");
    const axis = window.__speechAxes?.axes?.[id];
    const hints = {
      rate: "말한 길이와 내용이 확인된 녹음이 있으면 이 항목을 볼 수 있어요.",
      clarity:
        axis?.hint ||
        "전사와 녹음을 대조해 확인할 부분을 찾을 수 있어요. 개별 발음 정확도 점수는 제공하지 않아요.",
      strength: "녹음의 강도 변화와 시간 구간이 확인되면 이 항목을 볼 수 있어요. 단어 경계가 확인된 경우 단어별 상대 강도도 비교해요.",
      fluency: "말한 구간이 확인된 녹음이 있으면 이 항목을 볼 수 있어요.",
      impression: axis?.hint || "실제 발화의 운율은 준비 중이에요.",
    };
    const evidence = speakingProfile?.radarEvidence?.find(row=>row.id===id);
    const records = (speakingProfile?.records || []).filter(row=>evidence?.takeIds.includes(row.id));
    document.getElementById('profile-axis-detail').innerHTML = `<strong>${escapeHtml(axis?.label || id)}</strong><br>${escapeHtml(hints[id] || '')}<br>최근 녹음 10건 이내에서 확인한 참고 자료 ${records.length}건 (차트와 집계 기간이 다를 수 있어요)
      ${records.map(row=>row.hasAudio ? `<button type="button" class="btn" data-action="play-full" data-take="${escapeHtml(row.id)}">${escapeHtml(new Date(row.createdAt).toLocaleDateString('ko-KR'))} 녹음 듣기</button>` : '').join('')}`;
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
    const accessCode = document.getElementById("access-code")?.value?.trim() || "";
    profile = {
      displayName: document.getElementById("display-name")?.value.trim().slice(0,24) || "",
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
  btnSpeakingProfile?.addEventListener("click", showSpeakingProfile);
  axesSummary.addEventListener('click', showSpeakingProfile);
  document.getElementById('btn-profile-back').addEventListener('click', closeSpeakingProfile);
  document.getElementById('btn-profile-restart').addEventListener('click', restartFromOpening);
  document.addEventListener('keydown',event=>{if(event.key==='Escape' && !profileScreen.hidden) closeSpeakingProfile();});
  btnRecord.addEventListener("click", () => {
    if (recording) stopRecording(false);
    else startRecording();
  });
  btnSend.addEventListener("click", sendPending);
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    if (sending || changingScript || !currentScript) {setStatus('대본이 준비되면 파일을 선택해 주세요.');return;}
    if (recording) stopRecording(true);
    frozenScript = currentScript;
    setPendingBlob(file, "파일");
    previewUserRecording(file, true);
  });
  window.addEventListener("beforeunload", () => stopRecording(true));

  fetch("/api/health", fetchOpts)
    .then((r) => r.json())
    .then((d) => {
      const wrap = document.getElementById("access-code-wrap");
      if (wrap && d?.accessCodeRequired) wrap.hidden = false;
      if (d.providers) setModeBadge(d.providers);
    })
    .catch(() => {});
})();
