"""
Practice mode: run a full interview with no API key.

Questions come from ``question_bank.json``. Scoring is rule-based: it checks which
key points were mentioned and looks at length, signposting and filler words. It
cannot judge whether a statement is *correct*, and the UI says so.
"""

import json
import random
import re
from pathlib import Path

from .schemas import (
    Dimensions,
    EvaluateRequest,
    EvaluateResult,
    FollowUpRequest,
    FollowUpResponse,
    GenerateRequest,
    MatchRequest,
    MatchResult,
    Question,
    Requirement,
    Turn,
)

BANK: list[dict] = json.loads(
    (Path(__file__).parent / "question_bank.json").read_text(encoding="utf-8")
)["questions"]
_BY_TEXT = {q["question"]: q for q in BANK}

_LEVEL_NUM = {"fresher": 1, "beginner": 1, "intermediate": 2, "expert": 3}
_TIME_LIMIT = {1: 60, 2: 90, 3: 120}
_TARGET_WORDS = {"fresher": 50, "beginner": 65, "intermediate": 90, "expert": 120}

# Words in a job description that point to a topic in the bank.
_TOPIC_SIGNALS: dict[str, str] = {
    "GenAI & LLMs": r"gen\s?ai|generative|llms?|rag|prompt\w*|agents?|agentic|langchain|openai|claude|embeddings?|chatbots?",
    "Machine learning": r"machine learning|ml|mlops|deep learning|data scien\w+|pytorch|tensorflow|scikit\S*|models?|nlp",
    "Python": r"python|django|flask|fastapi|pandas",
    "Frontend & JavaScript": r"front[\s-]?end|full[\s-]?stack|javascript|typescript|react|vue|angular|next\.?js|css|ui",
    "SQL & databases": r"sql|postgres\w*|mysql|mongo\w*|databases?|data engineer\w*|analytics|etl|warehouse",
    "Backend & APIs": r"back[\s-]?end|full[\s-]?stack|apis?|rest|microservices?|java|golang|go|node\S*|spring|fastapi",
    "Cloud & DevOps": r"cloud|aws|azure|gcp|docker|kubernetes|k8s|devops|terraform|ci/cd|sre|infrastructure",
}


def detect_topics(text: str) -> dict[str, int]:
    """Count how strongly each bank topic is signalled by the text."""
    counts = {
        topic: len(re.findall(rf"(?<!\w)(?:{pattern})(?!\w)", text, re.IGNORECASE))
        for topic, pattern in _TOPIC_SIGNALS.items()
    }
    return {topic: n for topic, n in counts.items() if n}


def _slots(interview_type: str, n: int) -> list[str]:
    """The kind of question wanted at each position in the interview."""
    if interview_type != "mixed":
        return [interview_type] * n
    kinds = ["behavioural", "technical", "technical", "system_design", "technical"]
    return [kinds[i % len(kinds)] for i in range(n)]


def generate(req: GenerateRequest) -> list[Question]:
    signals = detect_topics(f"{req.jd}\n{req.background}")
    level = _LEVEL_NUM[req.level]
    avoid, focus = set(req.avoid), set(req.focus_topics)
    used_topics: dict[str, int] = {}
    chosen: list[dict] = []

    def cost(item: dict, kind: str) -> tuple:
        topic = item["topic"]
        relevant = topic in signals or topic in ("Behavioural", "System design")
        return (
            bool(focus) and topic not in focus,   # topics asked for come first
            item["kind"] != kind,                 # then the right kind
            bool(signals) and not relevant,       # then what the JD mentions
            item["question"] in avoid,            # then unseen questions
            abs(item["level"] - level),           # then the right difficulty
            used_topics.get(topic, 0),            # then variety
            -signals.get(topic, 0),
            random.random(),
        )

    for kind in _slots(req.interview_type, req.num_questions):
        pool = [q for q in BANK if q not in chosen]
        pick = min(pool, key=lambda item: cost(item, kind))
        chosen.append(pick)
        used_topics[pick["topic"]] = used_topics.get(pick["topic"], 0) + 1

    return [
        Question(
            id=i,
            question=q["question"],
            time_limit=_TIME_LIMIT[q["level"]],
            topic=q["topic"],
            kind=q["kind"],
            hints=q["hints"],
            key_points=[p["point"] for p in q["key_points"]],
        )
        for i, q in enumerate(chosen, start=1)
    ]


_GIVES_UP = re.compile(r"\b(don't know|do not know|not sure|no idea|can't answer|pass)\b")


def should_stop(req: FollowUpRequest) -> bool:
    """True at the follow-up limit, or when the latest reply is a plain "I don't know"."""
    latest = (req.turns[-1].answer if req.turns else req.answer).lower().replace("\u2019", "'")
    gave_up = len(latest.split()) < 12 and _GIVES_UP.search(latest)
    return len(req.turns) >= req.max_turns or bool(gave_up)


def _on_topic(item: dict | None, answer: str, turns: list[Turn]) -> str:
    """The text that earns key points: the main answer plus replies to probes.

    Probes are the bank's hints, which steer back to the question. The prepared
    follow-up asks something new, so its reply does not count.
    """
    probes = item["hints"] if item else []
    parts = [answer, *(t.answer for t in turns if t.question in probes)]
    return " ".join(parts).lower().replace("\u2019", "'")


def follow_up(req: FollowUpRequest) -> FollowUpResponse:
    """Probe while key points are missing, then ask the prepared follow-up, then move on."""
    done = FollowUpResponse(done=True)
    item = _BY_TEXT.get(req.question)
    asked = {t.question for t in req.turns}
    if item is None:
        generic = "Can you give me a specific example of that?"
        return done if generic in asked else FollowUpResponse(follow_up=generic)

    text = _on_topic(item, req.answer, req.turns)
    options = [item["follow_up"]]
    if not all(_mentions(text, p["match"]) for p in item["key_points"]):
        options = [h for h in item["hints"] if h.endswith("?")] + options
    fresh = [q for q in options if q not in asked]
    return FollowUpResponse(follow_up=fresh[0]) if fresh else done


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------

_SIGNPOSTS = re.compile(
    r"\b(first|firstly|second|secondly|then|next|finally|because|so that|therefore|"
    r"however|whereas|for example|for instance|such as|in contrast|as a result|"
    r"to summari[sz]e|overall|on the other hand)\b",
    re.IGNORECASE,
)
_EXAMPLES = re.compile(
    r"\b(for example|for instance|such as|when i|in my|we used|i used|imagine|\d+)\b",
    re.IGNORECASE,
)


def _mentions(text: str, prefixes: list[str]) -> bool:
    return any(re.search(rf"(?<!\w){re.escape(p)}", text) for p in prefixes)


def evaluate(req: EvaluateRequest) -> EvaluateResult:
    item = _BY_TEXT.get(req.question)
    text = _on_topic(item, req.answer, req.turns)
    combined = " ".join([req.answer, *(t.answer for t in req.turns)])
    words = len(text.split())

    points = item["key_points"] if item else []
    covered = [p["point"] for p in points if _mentions(text, p["match"])]
    missed = [p["point"] for p in points if p["point"] not in covered]
    coverage = len(covered) / len(points) if points else 0.5

    target = _TARGET_WORDS.get(req.level, 90)
    length = min(1.0, words / target)
    signposts = len({m.lower() for m in _SIGNPOSTS.findall(combined)})
    has_example = bool(_EXAMPLES.search(combined))
    fillers = req.delivery.fillers if req.delivery else 0
    filler_rate = fillers / max(1, len(combined.split()))
    wpm = req.delivery.wpm if req.delivery else None

    clarity = 9 - min(5, filler_rate * 60)
    if wpm and not 100 <= wpm <= 180:
        clarity -= 2
    dims = Dimensions(
        accuracy=10 * coverage,
        depth=10 * (0.75 * length + 0.25 * has_example),
        structure=10 * length * min(1.0, 0.3 + signposts * 0.2),
        clarity=clarity * min(1.0, words / 25),
    )
    score = (
        0.55 * dims.accuracy + 0.2 * dims.depth
        + 0.15 * dims.structure + 0.1 * dims.clarity
    )
    if not covered:
        score = min(score, 2)
    # A very short answer cannot be a strong one, whatever keywords it contains.
    score *= 0.6 + 0.4 * min(1.0, words / (0.6 * target))

    strengths, improvements = [], []
    if points and not missed:
        strengths.append("You covered every key point.")
    if has_example and words > 25:
        strengths.append("You backed the answer up with something concrete.")
    if signposts >= 3:
        strengths.append("Linking words made your reasoning easy to follow.")
    if missed:
        improvements.append("Work in: " + "; ".join(missed) + ".")
    if length < 0.6:
        improvements.append(
            f"Say more. You used {words} words; around {target} suits this level."
        )
    if not has_example:
        improvements.append("Add one specific example, ideally with a number.")
    if signposts < 2:
        improvements.append("Signpost your answer: first, then, because, as a result.")
    if filler_rate > 0.04:
        improvements.append(f"Pause instead of using filler words ({fillers} heard).")
    if wpm and wpm > 180:
        improvements.append(f"Slow down a little: {wpm} words a minute is fast.")

    if points:
        feedback = f"You touched on {len(covered)} of {len(points)} key points. "
    else:
        feedback = "This question is not in the practice bank, so its content was not checked. "
    if missed and covered:
        feedback += f"Adding \u201c{missed[0].lower()}\u201d would help most."
    elif missed:
        feedback += "Read the example answer, then try again in your own words."
    else:
        feedback += "Now work on making it tighter and more specific."

    return EvaluateResult(
        score=score,
        feedback=feedback,
        strengths=strengths,
        improvements=improvements[:3],
        dimensions=dims,
        covered_points=covered,
        missed_points=missed,
        model_answer=item["model_answer"] if item else "",
    )


# ---------------------------------------------------------------------------
# Resume and job match
# ---------------------------------------------------------------------------

# skill: (pattern, bank topic to practise)
SKILLS: dict[str, tuple[str, str]] = {
    "Python": (r"python", "Python"),
    "FastAPI": (r"fastapi", "Backend & APIs"),
    "Django": (r"django", "Python"),
    "Flask": (r"flask", "Python"),
    "pandas": (r"pandas", "Python"),
    "Java": (r"java", "Backend & APIs"),
    "Go": (r"golang|go(?= (?:developer|engineer|services?|microservices))", "Backend & APIs"),
    "Node.js": (r"node(?:\.?js)?", "Backend & APIs"),
    "REST APIs": (r"rest(?:ful)?(?: apis?)?|apis?", "Backend & APIs"),
    "Microservices": (r"micro-?services?", "Backend & APIs"),
    "Message queues": (r"kafka|rabbitmq|sqs|message queues?|job queues?", "System design"),
    "System design": (r"system design|distributed systems?|scalab\w+|architecture", "System design"),
    "Caching / Redis": (r"redis|memcached|caching", "System design"),
    "JavaScript": (r"javascript", "Frontend & JavaScript"),
    "TypeScript": (r"typescript", "Frontend & JavaScript"),
    "React": (r"react(?:\.?js)?", "Frontend & JavaScript"),
    "Vue or Angular": (r"vue(?:\.?js)?|angular", "Frontend & JavaScript"),
    "Accessibility": (r"accessib\w+|wcag|a11y", "Frontend & JavaScript"),
    "SQL": (r"sql|postgres\w*|mysql", "SQL & databases"),
    "NoSQL": (r"nosql|mongo\w*|dynamodb|cassandra", "SQL & databases"),
    "Data warehousing": (r"data warehous\w+|snowflake|bigquery|redshift|etl|dbt", "SQL & databases"),
    "Dashboards / BI": (r"dashboards?|tableau|power ?bi|looker", "SQL & databases"),
    "Docker": (r"docker|containers?", "Cloud & DevOps"),
    "Kubernetes": (r"kubernetes|k8s", "Cloud & DevOps"),
    "Terraform": (r"terraform|infrastructure as code", "Cloud & DevOps"),
    "Cloud platforms": (r"aws|azure|gcp|google cloud|cloud", "Cloud & DevOps"),
    "CI/CD": (r"ci/cd|github actions|jenkins|gitlab ci", "Cloud & DevOps"),
    "Monitoring": (r"monitoring|observability|prometheus|grafana|datadog", "Cloud & DevOps"),
    "Machine learning": (r"machine learning|ml|scikit-learn|sklearn", "Machine learning"),
    "Deep learning": (r"deep learning|pytorch|tensorflow|keras", "Machine learning"),
    "MLOps": (r"mlops|mlflow|model deployment|feature pipelines?", "Machine learning"),
    "Experiment design": (r"a/b test\w*|experiments?|experiment design|statistics", "Machine learning"),
    "LLM applications": (r"llms?|gen ?ai|generative ai|gpt|openai|langchain", "GenAI & LLMs"),
    "RAG": (r"rag|retrieval[- ]augmented", "GenAI & LLMs"),
    "Vector databases": (r"vector (?:databases?|stores?|search)|pgvector|pinecone|faiss|chroma|weaviate", "GenAI & LLMs"),
    "Prompt engineering": (r"prompt\w*(?: engineering)?", "GenAI & LLMs"),
    "AI agents": (r"agents?|agentic", "GenAI & LLMs"),
    "Automated testing": (r"unit tests?|tested|automated tests?|testing|pytest|jest|tdd", "Backend & APIs"),
    "Teamwork and communication": (r"communicat\w+|stakeholders?|collaborat\w+|non-technical|cross-functional", "Behavioural"),
    "Leadership and mentoring": (r"mentor\w*|led|lead(?:ing|ership)|managed", "Behavioural"),
}


def find_skill(pattern: str, text: str) -> re.Match | None:
    return re.search(rf"(?<![\w/])(?:{pattern})(?![\w/])", text, re.IGNORECASE)


def _line_around(text: str, match: re.Match) -> str:
    start = text.rfind("\n", 0, match.start()) + 1
    end = text.find("\n", match.end())
    line = text[start : end if end >= 0 else len(text)].strip()
    return line if len(line) <= 140 else line[:139].rstrip() + "\u2026"


def match(req: MatchRequest) -> MatchResult:
    """Compare known skill names. Finds mentions; it cannot judge experience."""
    requirements, focus = [], []
    for skill, (pattern, topic) in SKILLS.items():
        if not find_skill(pattern, req.jd):
            continue
        found = find_skill(pattern, req.background)
        if found:
            note = _line_around(req.background, found)
        else:
            note = ""
            if topic not in focus:
                focus.append(topic)
        requirements.append(
            Requirement(skill=skill, status="shown" if found else "missing", note=note)
        )

    if not requirements:
        return MatchResult(
            summary="No skills from the built-in list were found in this job description. "
            "Try pasting the full text."
        )
    gaps = [q for topic in focus for q in BANK if q["topic"] == topic and q["level"] == 2]
    return MatchResult(
        summary="For each gap, add it to your resume if you have really used it, "
        "or prepare an honest answer."
        if focus
        else "Every skill recognised in this job description appears in your resume.",
        requirements=requirements,
        likely_questions=[q["question"] for q in gaps[:4]],
        focus=focus,
    )
