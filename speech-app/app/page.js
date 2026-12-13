/**
 * App Router page — required so Grok Build classifies this as Next.js (not a
 * static `public/index.html` site). Vanilla coach UI mounts via /app.js.
 */
export default function HomePage() {
  return (
    <>
      <div className="atmosphere" aria-hidden="true" />

      <section
        id="opening"
        className="opening"
        role="dialog"
        aria-label="앱 시작 화면"
        aria-modal="true"
      >
        <div className="opening__bg" aria-hidden="true" />
        <button type="button" id="opening-skip" className="opening__skip">
          건너뛰기
        </button>
        <div className="opening__stage opening-stage">
          <div className="opening__line" aria-hidden="true" />
          <div className="opening-stage__scene" id="opening-scene">
            <img
              id="opening-key-visual"
              className="opening-stage__image"
              src="/images/key-visual.png"
              alt=""
              aria-hidden="true"
            />
            <svg
              id="opening-svg"
              className="opening__svg"
              viewBox="0 0 1024 1024"
              role="img"
              aria-label="음파에서 다섯 축 레이더로 바뀌는 시작 화면"
            />
          </div>
          <div className="opening__word-wrap">
            <div id="opening-word" className="opening__word" aria-hidden="true">
              <span className="opening__glyph" data-glyph="말">말</span>
              <span className="opening__glyph" data-glyph="을">을</span>
              <span className="opening__glyph" data-glyph="결">결</span>
              <span className="opening__glyph" data-glyph="과">과</span>
              <span className="opening__glyph" data-glyph="로">로</span>
            </div>
            <p id="opening-slogan" className="opening__slogan">
              집에서 하는 취준 스피치
            </p>
            <p className="sr-only">말결 집에서 하는 취준 스피치</p>
          </div>
          <button type="button" id="opening-start" className="opening__start">
            탭하여 시작
          </button>
        </div>
        <audio id="opening-audio" src="/audio/opening.mp3" preload="auto" />
        <audio id="opening-snap" src="/audio/snap.mp3?v=20261212e" preload="auto" />
      </section>

      <section
        id="onboarding"
        className="screen screen--onboarding"
        aria-labelledby="brand-title"
      >
        <header className="sr-only">
          <h1 id="brand-title" className="hero__lead">어떤 상황을 준비하고 싶나요?</h1>
        </header>

        <form id="profile-form" className="profile-form" autoComplete="on">
          <div className="onboarding-steps__bar">
            <button
              type="button"
              id="onboarding-back"
              className="btn btn--ghost onboarding-steps__back"
              hidden
            >
              이전
            </button>
            <ol className="onboarding-steps__dots" aria-label="진행">
              <li data-step-dot="" aria-current="step" />
              <li data-step-dot="" />
              <li data-step-dot="" />
              <li data-step-dot="" />
            </ol>
            <p id="onboarding-step-count" className="onboarding-steps__count">
              1/4
            </p>
          </div>
          <p id="onboarding-step-live" className="sr-only" aria-live="polite" />

          <div className="onboarding-steps__viewport">
            <div className="onboarding-step" data-onboarding-step="1">
              <h2 className="onboarding-step__title" tabIndex={-1}>
                어떤 상황을 준비하고 싶나요?
              </h2>
              <fieldset className="field field--situation">
                <legend className="field__label">상황</legend>
                <div className="situation-options" role="radiogroup" aria-label="상황">
                  <label className="chip chip--lg">
                    <input type="radio" name="situation" value="면접" defaultChecked />
                    <span>면접</span>
                  </label>
                  <label className="chip chip--lg">
                    <input type="radio" name="situation" value="현장" />
                    <span>현장</span>
                  </label>
                </div>
              </fieldset>

              <div id="interview-mode-wrap" className="field field--situation">
                <span className="field__label">면접 연습 방식</span>
                <div
                  className="situation-options"
                  role="radiogroup"
                  aria-label="면접 모드"
                >
                  <label className="chip">
                    <input
                      type="radio"
                      name="practiceMode"
                      value="read"
                      defaultChecked
                    />
                    <span>예시 답변 읽기</span>
                  </label>
                  <label className="chip">
                    <input type="radio" name="practiceMode" value="free" />
                    <span>내 말로 답하기</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="onboarding-step" data-onboarding-step="2" hidden>
              <h2 className="onboarding-step__title" tabIndex={-1}>
                나이
              </h2>
              <label className="field">
                <span className="field__label">나이</span>
                <input
                  id="age"
                  name="age"
                  type="number"
                  min={16}
                  max={80}
                  inputMode="numeric"
                  placeholder="예: 24"
                  required
                />
              </label>
            </div>

            <div className="onboarding-step" data-onboarding-step="3" hidden>
              <h2 className="onboarding-step__title" tabIndex={-1}>
                어떤 직무에 지원하시나요?
              </h2>
              <fieldset className="field field--situation">
                <legend className="field__label">어떤 직무에 지원하시나요?</legend>
                <label className="field">
                  <span className="field__label">희망 직무 (직접 입력)</span>
                  <input
                    id="job"
                    name="job"
                    type="text"
                    maxLength={80}
                    placeholder="예: 고객응대, 서비스, 연구직, 기획"
                    required
                  />
                </label>
                <div id="corpus-hint-wrap" className="field" hidden>
                  <span className="field__label">검색 대분류(말뭉치 코드)</span>
                  <div
                    id="corpus-hint-options"
                    className="situation-options situation-options--wrap"
                    role="radiogroup"
                    aria-label="AI Hub 검색 힌트"
                  />
                </div>
                <input type="hidden" id="job-id" name="jobId" value="custom" />
                <input type="hidden" id="occupation-hint" name="occupationHint" value="" />
              </fieldset>

              <label className="field" id="job-duties-wrap">
                <span className="field__label">
                  주로 어떤 일을 하는 직무인가요? (선택)
                </span>
                <input
                  id="job-duties"
                  name="jobDuties"
                  type="text"
                  maxLength={300}
                  placeholder="모호할 때 업무 단서를 적어 주세요"
                />
              </label>

            </div>
            <div className="onboarding-step" data-onboarding-step="4" hidden>
              <h2 className="onboarding-step__title" tabIndex={-1}>나에게 맞는 연습을 준비해요</h2>
              <label className="field" htmlFor="display-name">
                  <span className="field__label">이름 또는 닉네임</span>
                  <input id="display-name" name="displayName" type="text" maxLength="24" autoComplete="nickname" placeholder="불리고 싶은 이름" />
                </label>
                <label className="field">
                <span className="field__label">목표 인상 (선택)</span>
                <input
                  id="goal"
                  name="goal"
                  type="text"
                  maxLength={80}
                  placeholder="예: 차분하고 신뢰감 있게"
                />
              </label>

              <label className="field">
                <span className="field__label">관련 경험 (선택)</span>
                <textarea
                  id="experience"
                  name="experience"
                  maxLength={500}
                  rows={2}
                  placeholder="사실만 적어 주세요. 없는 경력·수치는 만들지 않습니다."
                />
              </label>

              <fieldset className="field field--situation">
                <legend className="field__label">
                  성별 선택 (선택 사항)
                </legend>
                <div
                  className="situation-options"
                  role="radiogroup"
                  aria-label="성별 선택"
                >
                  <label className="chip">
                    <input
                      type="radio"
                      name="genderGroup"
                      value=""
                      defaultChecked
                    />
                    <span>선택 안 함</span>
                  </label>
                  <label className="chip">
                    <input type="radio" name="genderGroup" value="male" />
                    <span>남성</span>
                  </label>
                  <label className="chip">
                    <input type="radio" name="genderGroup" value="female" />
                    <span>여성</span>
                  </label>
                </div>
              </fieldset>

              <p className="msg__note">성별은 모음 비교의 참고 기준에만 사용하며, 선택하지 않아도 연습할 수 있어요.</p>
              <aside className="privacy-note" aria-label="개인정보·데이터 안내">
                <p className="privacy-note__title">연습 데이터 안내</p>
                <ul className="privacy-note__list">
                  <li>
                    이름·녹음·전사·대본·나이/직군 등 연습 프로필이 이 앱 서버에
                    저장됩니다.
                  </li>
                  <li>
                    전사·참고 발화·코칭에는 ElevenLabs·OpenAI를, 목소리 인상 분석을 켠 경우에는 Google Gemini를 사용합니다. 해당 분석을 위해 음성이
                    전송될 수 있습니다. 필수 분석 서비스에 오류가 있으면 평가를 중단합니다.
                  </li>
                  <li>
                    운영자가 음향 워커를 켠 경우, 모음·피치 측정을 위해 녹음
                    WAV가 별도 분석 워커로 전송될 수 있습니다(전사·대본 본문은
                    보내지 않음).
                  </li>
                  <li>
                    현재 ETRI 발음평가는 사용하지 않습니다. 전사·음향 측정으로
                    코칭하며 개별 자음·모음의 정확도 점수를 제공하지 않습니다.
                  </li>
                  <li>
                    인증 키·원본 음성·개인 답변 전문은 일반 운영 로그에 남기지
                    않도록 설계되어 있습니다.
                  </li>
                </ul>
              </aside>
            </div>
          </div>

          <div className="onboarding-steps__footer">
            <button
              type="button"
              id="onboarding-next"
              className="btn btn--primary btn--block"
            >
              다음
            </button>
            <button type="submit" className="btn btn--primary btn--block" hidden>
              시작하기
            </button>
          </div>
        </form>
      </section>

      <section
        id="chat"
        className="screen screen--chat"
        hidden
        aria-label="스피치 연습"
      >
        <header className="chat-header">
          <div className="chat-header__brand-wrap">
            <p id="profile-summary" className="chat-header__meta" />
            <button type="button" id="axes-summary" className="chat-header__axes" aria-label="분석 가능한 항목 확인하기">
              분석 가능한 항목 0개 / 5개
            </button>
          </div>
          <div className="chat-header__actions">
          <button type="button" id="btn-speaking-profile" className="btn btn--ghost btn--profile" aria-label="내 말하기 프로필 열기" title="내 말하기 프로필">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="1.7"/><path d="M4 21v-2a8 8 0 0 1 16 0v2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
            <span>프로필</span>
          </button>
          <button type="button" id="btn-reset" className="btn btn--ghost btn--reset" aria-label="연습 설정으로 돌아가기" title="연습 설정으로 돌아가기">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 8M4 4v6h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
          </div>
        </header>

        <div id="radar-panel" className="radar-panel" aria-label="축 진행">
          <svg
            id="radar-svg"
            className="radar-svg"
            viewBox="0 0 120 120"
            role="img"
            aria-label="다섯 축 레이더"
          />
          <ul id="axis-list" className="axis-list" />
        </div>

        <div
          id="messages"
          className="messages"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
        />

        <footer className="composer">
          <div
            id="rec-status"
            className="composer__status"
            aria-live="polite"
          />
          <div className="composer__row">
            <label
              className="btn btn--icon btn--upload"
              title="음성 파일 업로드"
            >
              <span className="sr-only">파일 업로드</span>
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <input
                id="file-input"
                type="file"
                accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg"
                hidden
              />
            </label>

            <button
              type="button"
              id="btn-record"
              className="btn btn--record"
              aria-pressed="false"
              title="녹음 시작/종료"
            >
              <span className="btn-record__dot" aria-hidden="true" />
              <span id="btn-record-label">녹음</span>
            </button>

            <button
              type="button"
              id="btn-send"
              className="btn btn--primary"
              disabled
            >
              보내기
            </button>
          </div>
        </footer>
      </section>
    </>
  );
}
