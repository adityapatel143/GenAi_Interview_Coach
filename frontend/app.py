"""
AI Interview Coach — Frontend (Streamlit)
==========================================
A voice-based AI interview system with:
  - JD input + expertise level selection
  - AI-generated, level-calibrated questions
  - Per-question countdown timer (JS, non-blocking)
  - Browser-native SpeechRecognition for voice answers (no upload needed)
  - Browser-native speechSynthesis for question read-aloud (no API cost)
  - Per-question scores, feedback, strengths & improvement areas

Run (after starting backend on port 8001):
    uv run streamlit run frontend/app.py
"""

import json
import time
import uuid
from urllib.parse import quote

import requests
import streamlit as st

API_URL = "http://localhost:8001"

# ---------------------------------------------------------------------------
# Page config
# ---------------------------------------------------------------------------

st.set_page_config(
    page_title="AI Interview Coach",
    page_icon="🎙️",
    layout="centered",
    initial_sidebar_state="collapsed",
)

# ---------------------------------------------------------------------------
# Global CSS
# ---------------------------------------------------------------------------

st.markdown(
    """
    <style>
    /* ── Crisp rendering (fix Chrome blur) ─────── */
    * {
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        text-rendering: optimizeLegibility;
    }

    /* ── Background ─────────────────────────────── */
    [data-testid="stAppViewContainer"] {
        background: linear-gradient(160deg, #0d0d1a 0%, #1a1040 50%, #0d1a2a 100%);
        min-height: 100vh;
    }
    [data-testid="stHeader"]  { background: transparent !important; }
    [data-testid="stSidebar"] { background: rgba(255,255,255,0.03); }

    /* ── Question card (no backdrop-filter — avoids Chrome blur on text) ── */
    .q-card {
        background: rgba(40, 30, 80, 0.85);
        border: 1px solid rgba(162,155,254,0.25);
        border-radius: 18px;
        padding: 2rem 2.2rem;
        margin: 1rem 0 1.4rem;
    }
    .q-label {
        font-size: 0.78rem;
        font-weight: 700;
        letter-spacing: 2.5px;
        text-transform: uppercase;
        color: #a29bfe;
        margin-bottom: 0.6rem;
    }
    .q-text {
        font-size: 1.2rem;
        color: #f0f0f8;
        line-height: 1.7;
        font-weight: 500;
        letter-spacing: 0.01em;
    }

    /* ── Score badge ─────────────────────────────── */
    .score-badge {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 72px;
        height: 72px;
        border-radius: 50%;
        font-size: 1.35rem;
        font-weight: 800;
        margin: 0 auto;
    }
    .score-high { background: linear-gradient(135deg,#00b894,#00cec9); color:#fff; }
    .score-mid  { background: linear-gradient(135deg,#fdcb6e,#e17055); color:#fff; }
    .score-low  { background: linear-gradient(135deg,#d63031,#e84393); color:#fff; }

    /* ── Level badge ─────────────────────────────── */
    .level-badge {
        display: inline-block;
        padding: 4px 14px;
        border-radius: 20px;
        font-size: 0.75rem;
        font-weight: 700;
        letter-spacing: 1.5px;
        text-transform: uppercase;
    }
    .level-fresher      { background:#74b9ff22; color:#74b9ff; border:1px solid #74b9ff55; }
    .level-beginner     { background:#55efc422; color:#55efc4; border:1px solid #55efc455; }
    .level-intermediate { background:#fdcb6e22; color:#fdcb6e; border:1px solid #fdcb6e55; }
    .level-expert       { background:#e84393aa; color:#ff79c6; border:1px solid #ff79c655; }

    /* ── Result card ─────────────────────────────── */
    .result-card {
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 14px;
        padding: 1.4rem 1.6rem;
        margin: 0.6rem 0;
    }

    /* ── Progress bar overrides ──────────────────── */
    [data-testid="stProgress"] > div > div { border-radius: 8px; }

    /* ── Button tweaks ───────────────────────────── */
    div[data-testid="stButton"] > button[kind="primary"] {
        background: linear-gradient(135deg, #6c5ce7, #a29bfe);
        border: none;
        color: white;
        font-weight: 700;
    }
    </style>
    """,
    unsafe_allow_html=True,
)

# ---------------------------------------------------------------------------
# Session-state initialisation
# ---------------------------------------------------------------------------

_DEFAULTS: dict = {
    "page": "setup",           # setup | interview | evaluating | results
    "questions": [],           # list[dict] from API
    "current_q": 0,            # current question index
    "q_start_times": {},       # idx → unix timestamp (when question was shown)
    "transcripts": {},         # idx → str (final answer text)
    "results": [],             # list[dict] — final evaluations
    "jd": "",
    "level": "intermediate",
    "num_questions": 5,
    "timer_minutes": 2,        # per-question time limit chosen by user (1–5 min)
    "tts_played": set(),       # set of idx whose question has already been read aloud
    "tts_enabled": None,       # bool | None — fetched once from backend
    "session_id": "",          # UUID generated each interview; scopes browser STT keys
}

for _k, _v in _DEFAULTS.items():
    if _k not in st.session_state:
        st.session_state[_k] = _v

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _post(endpoint: str, **kwargs):
    """POST to the backend. Returns parsed JSON or None on error."""
    try:
        r = requests.post(f"{API_URL}{endpoint}", **kwargs, timeout=90)
        r.raise_for_status()
        return r.json()
    except requests.RequestException as exc:
        st.error(f"Backend error: {exc}")
        return None


def _score_cls(s: int) -> str:
    if s >= 7:
        return "score-high"
    if s >= 4:
        return "score-mid"
    return "score-low"


def _is_tts_enabled() -> bool:
    """Check once per session whether the backend has TTS enabled."""
    if st.session_state.tts_enabled is None:
        try:
            r = requests.get(f"{API_URL}/api/tts-enabled", timeout=5)
            st.session_state.tts_enabled = r.json().get("enabled", False)
        except Exception:
            st.session_state.tts_enabled = False
    return st.session_state.tts_enabled


def _browser_tts(idx: int, question_text: str) -> None:
    """Read the question aloud using the browser's built-in speechSynthesis API.
    No backend call, no API cost — pure Web Speech API.
    """
    if idx in st.session_state.tts_played:
        return
    # json.dumps handles all escaping so it is safe to embed in a JS string literal
    js_text = json.dumps(question_text)
    st.html(
        f"""
        <script>
        (function(){{
          if (!('speechSynthesis' in window)) return;
          window.speechSynthesis.cancel();
          var u = new SpeechSynthesisUtterance({js_text});
          u.rate  = 0.92;
          u.pitch = 1.0;
          u.volume = 1.0;
          window.speechSynthesis.speak(u);
        }})();
        </script>
        """
    )
    st.session_state.tts_played.add(idx)


def _browser_stt_widget(
    idx: int, session_id: str, time_limit: int, start_ms: int, question: str = ""
) -> None:
    """Embed the STT+timer widget via an allow="microphone" iframe pointing to the backend.

    start_ms is the epoch millisecond timestamp when this question first appeared.
    The iframe URL is stable across Streamlit reruns so the browser keeps the same
    document alive — the countdown and recording auto-stop never reset on reruns.
    """
    key = f"{session_id}_q{idx}"
    src = (
        f"{API_URL}/api/stt-widget"
        f"?key={quote(key)}&time_limit={time_limit}&start_ms={start_ms}&question={quote(question)}"
    )
    st.markdown(
        f'<iframe src="{src}" allow="microphone" width="100%" height="380" '
        f'frameborder="0" style="border-radius:14px;"></iframe>',
        unsafe_allow_html=True,
    )


def _render_timer(remaining: int, time_limit: int) -> None:
    """Inject a self-ticking JS countdown timer (no Streamlit reruns needed)."""
    pct = max(0.0, remaining / time_limit * 100)
    color = "#00b894" if pct > 40 else ("#fdcb6e" if pct > 20 else "#d63031")
    st.html(
        f"""
        <div style="font-family:'Segoe UI',sans-serif; padding:4px 0 8px; min-height:70px;">
          <div id="t" style="font-size:2rem;font-weight:800;color:{color};letter-spacing:-1px;">
            ⏱ {remaining}s
          </div>
          <div style="height:7px;background:rgba(255,255,255,0.1);border-radius:4px;margin-top:8px;overflow:hidden;">
            <div id="bar" style="height:100%;width:{pct:.1f}%;background:{color};border-radius:4px;transition:width 1s linear,background 1s;"></div>
          </div>
        </div>
        <script>
        (function(){{
          let r={remaining}, total={time_limit};
          const el=document.getElementById('t'), bar=document.getElementById('bar');
          function c(v){{
            const p=v/total;
            return p>0.4?'#00b894':p>0.2?'#fdcb6e':'#d63031';
          }}
          const iv=setInterval(()=>{{
            r--;
            if(r<=0){{
              r=0; clearInterval(iv);
              el.innerHTML="⌛ Time&apos;s up!"; el.style.color='#d63031';
              bar.style.width='0%'; return;
            }}
            const col=c(r);
            el.textContent='⏱ '+r+'s';
            el.style.color=col;
            bar.style.width=((r/total)*100).toFixed(1)+'%';
            bar.style.background=col;
          }},1000);
        }})();
        </script>
        """
    )


# ---------------------------------------------------------------------------
# Page: SETUP
# ---------------------------------------------------------------------------


def page_setup() -> None:
    st.markdown("## 🎙️ AI Interview Coach")
    st.markdown(
        "Enter a job description, pick your level, and practice with AI-generated "
        "interview questions — answer by voice and get instant feedback."
    )
    st.divider()

    col_jd, col_opts = st.columns([3, 2])

    with col_jd:
        jd = st.text_area(
            "📋 Job Description / Role",
            value=st.session_state.jd,
            placeholder=(
                "Paste the job description here, or describe the role you want to "
                "practice for…\n\nExample: Senior Python Developer with FastAPI, "
                "PostgreSQL, Docker and AWS experience…"
            ),
            height=220,
        )

    with col_opts:
        level = st.selectbox(
            "🎯 Expertise Level",
            options=["fresher", "beginner", "intermediate", "expert"],
            index=["fresher", "beginner", "intermediate", "expert"].index(
                st.session_state.level
            ),
            format_func=lambda x: {
                "fresher":      "🌱  Fresher  (no experience)",
                "beginner":     "📚  Beginner  (0–1 yr)",
                "intermediate": "⚡  Intermediate  (2–4 yrs)",
                "expert":       "🏆  Expert  (5+ yrs)",
            }[x],
        )

        num_q = st.slider(
            "Number of Questions",
            min_value=3,
            max_value=10,
            value=st.session_state.num_questions,
        )

        _timer_opts = {1: "1 min", 2: "2 min", 3: "3 min", 4: "4 min", 5: "5 min"}
        timer_minutes = st.selectbox(
            "⏱ Time per Question",
            options=list(_timer_opts.keys()),
            index=st.session_state.timer_minutes - 1,
            format_func=lambda x: _timer_opts[x],
        )

        _level_desc = {
            "fresher":      "No prior work experience — basic conceptual questions",
            "beginner":     "0–1 year experience — foundational questions",
            "intermediate": "2–4 years experience — scenario-based questions",
            "expert":       "5+ years experience — deep architecture questions",
        }[level]
        st.markdown(
            f"""
            <div style="margin-top:1rem;padding:0.8rem 1rem;
                        background:rgba(255,255,255,0.05);border-radius:10px;">
              <span class="level-badge level-{level}">{level}</span>
              <p style="margin:0.5rem 0 0;font-size:0.82rem;color:#b2bec3;">
                {_level_desc}
              </p>
            </div>
            """,
            unsafe_allow_html=True,
        )

    st.markdown("")
    if st.button("🚀  Generate Questions & Start Interview", type="primary", use_container_width=True):
        if not (jd or "").strip():
            st.warning("Please enter a job description before continuing.")
            return
        if num_q < 1:
            st.warning("Please select at least 1 question.")
            return

        with st.spinner("Generating tailored interview questions…"):
            data = _post(
                "/api/generate-questions",
                json={"jd": jd, "level": level, "num_questions": num_q},
            )

        if data:
            st.session_state.jd = jd or ""
            st.session_state.level = level
            st.session_state.num_questions = num_q
            st.session_state.timer_minutes = timer_minutes
            # Override AI-generated time limits with the user's chosen value
            time_limit_secs = timer_minutes * 60
            for q in data["questions"]:
                q["time_limit"] = time_limit_secs
            st.session_state.questions = data["questions"]
            st.session_state.current_q = 0
            st.session_state.q_start_times = {}
            st.session_state.transcripts = {}
            st.session_state.tts_played = set()
            st.session_state.results = []
            st.session_state.session_id = str(uuid.uuid4())
            st.session_state.page = "interview"
            st.rerun()


# ---------------------------------------------------------------------------
# Page: INTERVIEW
# ---------------------------------------------------------------------------


def page_interview() -> None:
    questions = st.session_state.questions
    idx: int = st.session_state.current_q
    q: dict = questions[idx]
    total: int = len(questions)

    # -- Start timer for this question
    if idx not in st.session_state.q_start_times:
        st.session_state.q_start_times[idx] = time.time()

    elapsed = int(time.time() - st.session_state.q_start_times[idx])
    remaining = max(0, q["time_limit"] - elapsed)

    # ── Header ────────────────────────────────────────────────────────────
    st.progress((idx) / total)
    hdr_l, hdr_r = st.columns([3, 1])
    hdr_l.markdown(f"#### Question {idx + 1} of {total}")
    hdr_r.markdown(
        f"<div style='text-align:right'>"
        f"<span class='level-badge level-{st.session_state.level}'>"
        f"{st.session_state.level}</span></div>",
        unsafe_allow_html=True,
    )

    # ── Question card ─────────────────────────────────────────────────────
    st.markdown(
        f"""
        <div class="q-card">
          <div class="q-label">Question {idx + 1}</div>
          <div class="q-text">{q['question']}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    # ── STT recorder + countdown timer (both embedded in the same iframe) ────
    # The iframe URL is stable per-question, so Streamlit reruns won't reset the timer.
    start_ms = int(st.session_state.q_start_times[idx] * 1000)
    _browser_stt_widget(
        idx, st.session_state.session_id, q["time_limit"], start_ms, q["question"]
    )

    # ── Auto-load when timer has expired (remaining == 0) ────────────────
    already_answered = idx in st.session_state.transcripts

    if remaining == 0 and not already_answered:
        key_str = f"{st.session_state.session_id}_q{idx}"
        try:
            r = requests.get(f"{API_URL}/api/browser-transcript/{key_str}", timeout=5)
            if r.status_code == 200:
                st.session_state.transcripts[idx] = r.json()["transcript"]
                already_answered = True
                st.rerun()
        except requests.RequestException:
            pass  # no answer saved yet — user can still load manually

    # ── Manual load button ────────────────────────────────────────────────
    load_col, _ = st.columns([1, 1])
    with load_col:
        if not already_answered:
            if st.button("📥  Load Answer", key=f"load_q{idx}", use_container_width=True):
                key_str = f"{st.session_state.session_id}_q{idx}"
                try:
                    r = requests.get(f"{API_URL}/api/browser-transcript/{key_str}", timeout=10)
                    if r.status_code == 200:
                        st.session_state.transcripts[idx] = r.json()["transcript"]
                        already_answered = True
                        st.rerun()
                    else:
                        st.warning("No answer recorded yet — speak first, then click Load Answer.")
                except requests.RequestException as exc:
                    st.error(f"Could not fetch answer: {exc}")

    # ── Show / edit transcript ────────────────────────────────────────────
    st.markdown("")
    if already_answered:
        st.markdown("**📝 Your Answer (edit if needed):**")
        # auto-growing: height scales with content (min 90, max ~400)
        answer_text = st.session_state.transcripts[idx]
        dynamic_height = min(400, max(90, len(answer_text) // 2))
        edited = st.text_area(
            "Your answer:",
            value=answer_text,
            key=f"edit_q{idx}",
            height=dynamic_height,
            label_visibility="collapsed",
        )
        st.session_state.transcripts[idx] = edited
    else:
        # Text fallback for unsupported browsers
        with st.expander("✍️  Prefer to type your answer instead?"):
            typed = st.text_area("Type your answer here:", key=f"text_q{idx}", height=100)
            if st.button("✅  Use this answer", key=f"use_text_{idx}"):
                st.session_state.transcripts[idx] = typed
                st.rerun()

    st.divider()

    # ── Navigation ────────────────────────────────────────────────────────
    is_last = idx == total - 1
    can_proceed = idx in st.session_state.transcripts

    nav_l, nav_mid, nav_r = st.columns(3)

    with nav_l:
        if st.button("⏭️  Skip Question", use_container_width=True):
            st.session_state.transcripts.setdefault(idx, "(skipped — no answer given)")
            if is_last:
                st.session_state.page = "evaluating"
            else:
                st.session_state.current_q += 1
            st.rerun()

    with nav_mid:
        if st.button("🚪  End Interview", use_container_width=True):
            # Mark all remaining questions as skipped and go straight to evaluation
            for i in range(total):
                st.session_state.transcripts.setdefault(i, "(skipped — interview ended early)")
            st.session_state.page = "evaluating"
            st.rerun()

    with nav_r:
        btn_label = "🏁  Finish & Get Results" if is_last else "➡️  Next Question"
        if st.button(btn_label, type="primary", use_container_width=True, disabled=not can_proceed):
            if is_last:
                st.session_state.page = "evaluating"
            else:
                st.session_state.current_q += 1
            st.rerun()

    if not can_proceed:
        st.caption("Record your answer and click 'Load Answer', or type it below, to proceed.")


# ---------------------------------------------------------------------------
# Page: EVALUATING (transition)
# ---------------------------------------------------------------------------


def page_evaluating() -> None:
    st.markdown("## 🤖 Evaluating your answers…")
    st.markdown("Please wait while the AI reviews each response.")

    questions = st.session_state.questions
    results: list[dict] = []

    progress_bar = st.progress(0.0)
    status = st.empty()

    for i, q in enumerate(questions):
        status.markdown(f"**Evaluating Q{i + 1} of {len(questions)}…**")
        transcript = st.session_state.transcripts.get(i, "(no answer)")
        data = _post(
            "/api/evaluate",
            json={
                "question": q["question"],
                "answer": transcript,
                "level": st.session_state.level,
                "jd_context": st.session_state.jd[:600],
            },
        )
        if data:
            results.append(
                {
                    "question": q["question"],
                    "transcript": transcript,
                    "score": data["score"],
                    "feedback": data["feedback"],
                    "strengths": data.get("strengths", []),
                    "improvements": data.get("improvements", []),
                }
            )
        else:
            results.append(
                {
                    "question": q["question"],
                    "transcript": transcript,
                    "score": 0,
                    "feedback": "Evaluation could not be completed.",
                    "strengths": [],
                    "improvements": ["Please check your API connection and retry."],
                }
            )
        progress_bar.progress((i + 1) / len(questions))

    status.markdown("✅ **All done! Loading your results…**")
    st.session_state.results = results
    st.session_state.page = "results"
    st.rerun()


# ---------------------------------------------------------------------------
# Page: RESULTS
# ---------------------------------------------------------------------------


def page_results() -> None:
    results = st.session_state.results
    if not results:
        st.warning("No results to show. Please complete an interview first.")
        return

    total = len(results)
    raw_total = sum(r["score"] for r in results)
    avg = raw_total / total
    max_score = total * 10

    # ── Overall summary ────────────────────────────────────────────────────
    st.markdown("## 🏆 Interview Results")

    grade_label, grade_color = (
        ("Excellent", "#00b894") if avg >= 8 else
        ("Good",      "#00cec9") if avg >= 6 else
        ("Fair",      "#fdcb6e") if avg >= 4 else
        ("Needs Work","#d63031")
    )

    st.markdown(
        f"<h3 style='color:{grade_color};text-align:center;margin:0.2rem 0 1rem'>"
        f"{grade_label} Performance</h3>",
        unsafe_allow_html=True,
    )

    m1, m2, m3 = st.columns(3)
    m1.metric("Total Score", f"{raw_total} / {max_score}")
    m2.metric("Average Score", f"{avg:.1f} / 10")
    m3.metric("Questions", total)

    st.progress(avg / 10)

    # ── Level badge ────────────────────────────────────────────────────────
    lvl = st.session_state.level
    st.markdown(
        f"<div style='text-align:center;margin:0.5rem 0 1.5rem'>"
        f"<span class='level-badge level-{lvl}'>{lvl}</span></div>",
        unsafe_allow_html=True,
    )

    st.divider()

    # ── Per-question breakdown ─────────────────────────────────────────────
    st.markdown("### 📋 Question-by-Question Breakdown")

    for i, r in enumerate(results):
        sc = r["score"]
        sc_cls = _score_cls(sc)

        with st.expander(
            f"Q{i + 1}  ·  Score: {sc}/10  ·  {r['question'][:75]}…", expanded=True
        ):
            col_score, col_detail = st.columns([1, 5])

            with col_score:
                st.markdown(
                    f"<div class='score-badge {sc_cls}'>{sc}<br>"
                    f"<span style='font-size:0.65rem'>/10</span></div>",
                    unsafe_allow_html=True,
                )

            with col_detail:
                st.markdown(f"**📌 Question:** {r['question']}")
                st.markdown(f"**💬 Feedback:** {r['feedback']}")

                if r.get("strengths"):
                    st.markdown("**✅ Strengths:**")
                    for s in r["strengths"]:
                        st.markdown(f"&nbsp;&nbsp;&nbsp;• {s}", unsafe_allow_html=True)

                if r.get("improvements"):
                    st.markdown("**🔧 Areas to Improve:**")
                    for imp in r["improvements"]:
                        st.markdown(f"&nbsp;&nbsp;&nbsp;• {imp}", unsafe_allow_html=True)

            # Transcript in a nested expander to keep things tidy
            ans = r.get("transcript", "")
            if ans and ans not in ("(skipped — no answer given)", "(no answer)"):
                with st.expander("📝 Your Answer (transcript)"):
                    st.markdown(f"*{ans}*")

    st.divider()

    # ── Action buttons ─────────────────────────────────────────────────────
    btn_l, btn_r = st.columns(2)
    with btn_l:
        if st.button("🔄  Try Same JD Again", use_container_width=True):
            st.session_state.current_q = 0
            st.session_state.q_start_times = {}
            st.session_state.transcripts = {}
            st.session_state.tts_played = set()
            st.session_state.results = []
            st.session_state.session_id = str(uuid.uuid4())
            st.session_state.page = "interview"
            st.rerun()

    with btn_r:
        if st.button("🏠  New Interview", type="primary", use_container_width=True):
            for key in list(_DEFAULTS.keys()):
                if key in st.session_state:
                    del st.session_state[key]
            st.rerun()


# ---------------------------------------------------------------------------
# Router
# ---------------------------------------------------------------------------

_page = st.session_state.get("page", "setup")

if _page == "setup":
    page_setup()
elif _page == "interview":
    page_interview()
elif _page == "evaluating":
    page_evaluating()
elif _page == "results":
    page_results()
else:
    st.session_state.page = "setup"
    st.rerun()
