"""Voice recorder embedded by the classic Streamlit UI (frontend/app.py) in an iframe."""

import json
from collections import OrderedDict

from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

router = APIRouter()

# ---------------------------------------------------------------------------
# Browser STT transcript store
# ---------------------------------------------------------------------------
# JS (SpeechRecognition) running in the browser POSTs the transcript here.
# Streamlit then GETs it by key to pull the answer into session state.
# Bounded to 500 entries to avoid unbounded memory growth.

_browser_transcripts: OrderedDict[str, str] = OrderedDict()
_MAX_TRANSCRIPT_STORE = 500


class BrowserTranscriptIn(BaseModel):
    key: str
    transcript: str


@router.post("/api/browser-transcript")
async def save_browser_transcript(req: BrowserTranscriptIn) -> dict:
    """Called by the in-browser SpeechRecognition JS to persist the transcript."""
    if len(_browser_transcripts) >= _MAX_TRANSCRIPT_STORE:
        _browser_transcripts.popitem(last=False)  # evict oldest
    _browser_transcripts[req.key] = req.transcript
    return {"ok": True}


@router.get("/api/browser-transcript/{key}")
async def get_browser_transcript(key: str) -> dict:
    """Streamlit polls this to retrieve the transcript the JS already saved."""
    transcript = _browser_transcripts.get(key)
    if transcript is None:
        raise HTTPException(status_code=404, detail="Transcript not ready yet.")
    return {"transcript": transcript}


# ---------------------------------------------------------------------------
# STT widget — served as a standalone page so it can be embedded with
# allow="microphone" on the <iframe>, which Chrome requires for
# SpeechRecognition to work inside any iframe context.
# ---------------------------------------------------------------------------


@router.get("/api/stt-widget", response_class=HTMLResponse)
async def stt_widget_page(
    key: str, time_limit: int, start_ms: int, question: str = ""
) -> HTMLResponse:
    """Standalone HTML page for the browser STT recording widget with integrated countdown timer.

    Parameters
    ----------
    key        : unique transcript key (session_id + question index)
    time_limit : question time limit in seconds
    start_ms   : Unix epoch **milliseconds** when this question was first shown.
                 The widget computes its own deadline = start_ms + time_limit * 1000,
                 so the countdown and recording auto-stop are always in sync with the
                 question's actual deadline — regardless of when the user clicks Start.
    question   : question text (optional) — enables the '🔊 Hear Question' TTS button.

    The URL parameters are stable for the lifetime of a question, so Streamlit
    reruns will not reload the iframe (browser keeps the same document alive).
    """
    # Escape "<" so a value containing </script> cannot break out of the script tag.
    js_key      = json.dumps(key).replace("<", "\\u003c")
    js_question = json.dumps(question).replace("<", "\\u003c")

    tts_button = (
        '<button id="btn-tts" type="button">🔊 Hear Question</button>'
        if question else ""
    )
    tts_script = (
        f"""
  var btnTts = document.getElementById('btn-tts');
  if (btnTts) {{
    btnTts.onclick = function() {{
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance({js_question});
      u.rate = 0.92; u.pitch = 1.0; u.volume = 1.0;
      window.speechSynthesis.speak(u);
    }};
  }}"""
        if question else ""
    )

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    font-family: 'Segoe UI', Arial, sans-serif;
    background: rgba(25, 20, 60, 0.92);
    color: #f0f0f8;
    padding: 0.75rem 1.1rem 0.9rem;
    -webkit-font-smoothing: antialiased;
  }}
  #timer-val {{
    font-size: 1.75rem;
    font-weight: 800;
    letter-spacing: -1px;
    color: #00b894;
  }}
  #timer-track {{
    height: 7px;
    background: rgba(255,255,255,0.1);
    border-radius: 4px;
    margin: 5px 0 11px;
    overflow: hidden;
  }}
  #timer-bar {{
    height: 100%;
    width: 100%;
    background: #00b894;
    border-radius: 4px;
    transition: width 0.5s linear, background 0.5s;
  }}
  button {{
    padding: 9px 20px; border-radius: 8px; border: none;
    font-size: 0.9rem; font-weight: 700; cursor: pointer;
    margin-right: 8px; margin-bottom: 8px;
  }}
  #btn-start {{ background: linear-gradient(135deg, #6c5ce7, #a29bfe); color: #fff; }}
  #btn-stop  {{ background: #e17055; color: #fff; }}
  #btn-tts   {{
    background: rgba(255,255,255,0.08);
    color: #a29bfe;
    border: 1px solid rgba(162,155,254,0.4);
  }}
  button:disabled {{ opacity: 0.4; cursor: default; }}
  #live-text {{
    margin-top: 8px;
    min-height: 52px;
    max-height: 160px;
    overflow-y: auto;
    background: rgba(0, 0, 0, 0.35);
    border-radius: 8px;
    padding: 10px 13px;
    font-size: 0.93rem;
    line-height: 1.6;
    color: #dfe6e9;
    white-space: pre-wrap;
    word-break: break-word;
  }}
  #status {{
    margin-top: 7px;
    font-size: 0.8rem;
    color: #a29bfe;
    min-height: 1.2em;
  }}
  #saved-msg {{
    margin-top: 7px;
    font-size: 0.82rem;
    color: #00b894;
    display: none;
    font-weight: 600;
  }}
</style>
</head>
<body>
  <div id="timer-val">⏱ …</div>
  <div id="timer-track"><div id="timer-bar"></div></div>
  <div>
    <button id="btn-start" type="button">🎙️ Start Recording</button>
    <button id="btn-stop"  type="button" disabled>⏹️ Stop</button>
    {tts_button}
  </div>
  <div id="live-text">Your answer will appear here as you speak…</div>
  <div id="status"></div>
  <div id="saved-msg">✅ Answer saved — click <strong>Load Answer</strong> above.</div>
<script>
(function() {{
  // ── Constants ────────────────────────────────────────────────────────────
  var KEY        = {js_key};
  var TIME_LIMIT = {time_limit};               // seconds (for % calculation)
  var DEADLINE   = {start_ms} + TIME_LIMIT * 1000;  // absolute epoch ms
{tts_script}
  // ── Timer helpers ────────────────────────────────────────────────────────
  var timerVal = document.getElementById('timer-val');
  var timerBar = document.getElementById('timer-bar');

  function msLeft()   {{ return Math.max(0, DEADLINE - Date.now()); }}
  function secsLeft() {{ return Math.ceil(msLeft() / 1000); }}

  function timerColor(rem) {{
    var p = rem / TIME_LIMIT;
    return p > 0.4 ? '#00b894' : p > 0.2 ? '#fdcb6e' : '#d63031';
  }}

  function renderTimer() {{
    var rem = secsLeft();
    var col = timerColor(rem);
    if (rem <= 0) {{
      timerVal.textContent      = "⌛ Time's up!";
      timerVal.style.color      = '#d63031';
      timerBar.style.width      = '0%';
      timerBar.style.background = '#d63031';
    }} else {{
      timerVal.textContent      = '⏱ ' + rem + 's';
      timerVal.style.color      = col;
      timerBar.style.width      = (rem / TIME_LIMIT * 100).toFixed(1) + '%';
      timerBar.style.background = col;
    }}
  }}

  renderTimer();  // paint immediately on widget load

  // ── Shared state ─────────────────────────────────────────────────────────
  var finished    = false;
  var isRecording = false;
  var rec         = null;

  // ── saveAndFinish — called by timer expiry OR user clicking Stop ─────────
  function saveAndFinish() {{
    if (finished) return;
    finished = true;
    if (rec && isRecording) {{ try {{ rec.stop(); }} catch (e) {{}} }}
    isRecording = false;
    var liveEl = document.getElementById('live-text');
    var answer = (rec ? (window._finalText || '').trim() : '') || liveEl.textContent.trim();
    var PLACEHOLDER = 'Your answer will appear here as you speak…';
    if (answer && answer !== PLACEHOLDER && answer !== 'Listening…') {{
      document.getElementById('status').textContent = '⬆️ Saving answer…';
      fetch('/api/browser-transcript', {{
        method: 'POST',
        headers: {{ 'Content-Type': 'application/json' }},
        body: JSON.stringify({{ key: KEY, transcript: answer }})
      }}).then(function() {{
        document.getElementById('status').textContent = '';
        document.getElementById('saved-msg').style.display = 'block';
        document.getElementById('btn-start').disabled = false;
        document.getElementById('btn-stop').disabled  = true;
      }}).catch(function() {{
        document.getElementById('status').textContent = '❌ Could not save — check backend.';
        document.getElementById('btn-start').disabled = false;
        document.getElementById('btn-stop').disabled  = true;
        finished = false;  // allow retry
      }});
    }} else {{
      document.getElementById('status').textContent = 'Nothing detected — try again.';
      liveEl.textContent = PLACEHOLDER;
      document.getElementById('btn-start').disabled = false;
      document.getElementById('btn-stop').disabled  = true;
      finished = false;  // allow retry
    }}
  }}

  // ── Countdown interval — drives both the visual timer and auto-stop ───────
  var timerIv = setInterval(function() {{
    renderTimer();
    if (msLeft() <= 0) {{
      clearInterval(timerIv);
      if (!finished) {{
        document.getElementById('status').textContent = '⌛ Time is up — saving answer…';
        saveAndFinish();
      }}
    }}
  }}, 500);  // 500 ms ticks keep display smooth without excess CPU

  // ── Speech Recognition setup ─────────────────────────────────────────────
  var SRClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SRClass) {{
    document.getElementById('btn-start').style.display = 'none';
    document.getElementById('btn-stop').style.display  = 'none';
    document.getElementById('live-text').innerHTML =
      '<span style="color:#e74c3c;">⚠️ <strong>Speech Recognition unavailable.</strong><br>'
      + 'Use Chrome / Edge, or type your answer in the text box below.</span>';
  }} else {{
    window._finalText = '';
    rec = new SRClass();
    rec.continuous     = true;
    rec.interimResults = true;
    rec.lang           = 'en-US';

    document.getElementById('btn-start').onclick = function() {{
      if (msLeft() <= 0) {{
        document.getElementById('status').textContent = '⌛ Time is already up for this question.';
        return;
      }}
      window._finalText = ''; isRecording = true; finished = false;
      document.getElementById('live-text').textContent = 'Listening…';
      document.getElementById('saved-msg').style.display = 'none';
      document.getElementById('btn-start').disabled = true;
      document.getElementById('btn-stop').disabled  = false;
      document.getElementById('status').textContent = '🔴 Recording — speak now…';
      try {{
        rec.start();
      }} catch (e) {{
        document.getElementById('status').textContent = '❌ Could not start mic: ' + e.message;
        document.getElementById('btn-start').disabled = false;
        document.getElementById('btn-stop').disabled  = true;
        isRecording = false;
      }}
    }};

    document.getElementById('btn-stop').onclick = function() {{ saveAndFinish(); }};

    rec.onresult = function(e) {{
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {{
        if (e.results[i].isFinal) window._finalText += e.results[i][0].transcript + ' ';
        else interim += e.results[i][0].transcript;
      }}
      var el = document.getElementById('live-text');
      el.textContent = window._finalText + interim;
      el.scrollTop = el.scrollHeight;
    }};

    rec.onend  = function() {{ isRecording = false; }};

    rec.onerror = function(e) {{
      if (e.error === 'no-speech') return;
      document.getElementById('status').textContent = '❌ Mic error: ' + e.error;
      isRecording = false;
      document.getElementById('btn-start').disabled = false;
      document.getElementById('btn-stop').disabled  = true;
    }};
  }}
}})();
</script>
</body>
</html>"""
    return HTMLResponse(content=html, headers={"Cache-Control": "no-store"})
