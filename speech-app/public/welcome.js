/* A tap-paced introduction after the opening; no timers advance the conversation. */
(() => {
  const onboarding = document.getElementById('onboarding');
  const nameField = document.getElementById('display-name');
  if (!onboarding || !nameField) return;
  const KEY = 'speechCoachDisplayName';
  let savedName = '';
  try { savedName = localStorage.getItem(KEY) || ''; } catch {}
  nameField.value = savedName;
  const welcome = document.createElement('section');
  welcome.id = 'welcome';
  welcome.className = 'welcome';
  welcome.hidden = true;
  welcome.tabIndex = -1;
  welcome.setAttribute('aria-label', 'AI 코치와 첫 인사');
  welcome.innerHTML = `<div class="welcome__light" aria-hidden="true"></div>
    <div class="welcome__content">
      <button type="button" class="welcome__tap" aria-label="시작하시려면 화면을 눌러주세요">
        <span class="welcome__sentence is-invitation" aria-live="polite">시작하시려면 화면을 눌러주세요</span>
      </button>
      <form class="welcome__name" hidden>
        <label for="welcome-name">이름 또는 닉네임</label>
        <input id="welcome-name" type="text" maxlength="24" autocomplete="nickname" enterkeyhint="next" placeholder="어떻게 불러드리면 될까요?" required />
        <p class="welcome__hint">실명 대신 편하게 불리고 싶은 이름도 좋아요.</p>
        <p class="welcome__error" role="alert"></p>
        <button type="submit">이 이름으로 시작하기</button>
      </form>
    </div>`;
  document.body.appendChild(welcome);
  const tap = welcome.querySelector('.welcome__tap');
  const sentence = welcome.querySelector('.welcome__sentence');
  const form = welcome.querySelector('form');
  const input = welcome.querySelector('input');
  const error = welcome.querySelector('.welcome__error');
  const lines = ['시작하시려면 화면을 눌러주세요', '반갑습니다!', '저는 당신과 함께 취업준비 스피치를 준비할 AI코치에요', '성함이 어떻게 되시나요?'];
  let phase = 0;
  let busy = false;
  let shown = false;

  function start() {
    if (shown || (savedName && new URLSearchParams(location.search).get('welcome') !== '1')) return false;
    shown = true;
    onboarding.hidden = true;
    welcome.hidden = false;
    document.body.classList.add('welcome-open');
    requestAnimationFrame(() => requestAnimationFrame(() => welcome.classList.add('is-lit')));
    welcome.focus({preventScroll:true});
    return true;
  }
  window.SpeechWelcome = { start };
  document.addEventListener('speech-opening-finished', start);
  if (document.getElementById('opening')?.hidden) start();

  tap.addEventListener('click', () => {
    if (busy || phase > 3) return;
    if (phase === 3) {
      phase = 4;
      welcome.classList.add('is-naming');
      form.hidden = false;
      input.value = savedName;
      tap.disabled = true;
      input.focus({preventScroll:true});
      return;
    }
    busy = true;
    sentence.classList.add('is-fading');
    window.setTimeout(() => {
      phase++;
      sentence.textContent = lines[phase];
      sentence.classList.remove('is-invitation', 'is-fading');
      tap.setAttribute('aria-label', `${lines[phase]}. 화면을 누르면 다음으로 이동합니다.`);
      window.setTimeout(() => { busy = false; }, 240);
    }, 200);
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = input.value.replace(/[\u0000-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim().slice(0,24);
    if (!name) { error.textContent = '불러드릴 이름을 입력해 주세요.'; input.focus(); return; }
    nameField.value = name;
    try { localStorage.setItem(KEY,name); } catch {}
    // Forced replay applies only to this onboarding visit, not subsequent refreshes.
    const url = new URL(window.location.href);
    url.searchParams.delete('opening');
    url.searchParams.delete('welcome');
    window.history.replaceState(window.history.state, '', url.href);
    welcome.hidden = true;
    onboarding.hidden = false;
    document.body.classList.remove('welcome-open');
    window.SpeechOnboarding?.focusCurrentStep();
  });
})();
