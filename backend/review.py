"""
Resume review: the fit score, and checks on suggested edits.

Suggestions change a document people send to employers, so nothing here trusts them
blindly. An edit must point at text that is really in the resume and may not introduce
numbers the resume does not contain. Additions always hold a blank only the candidate can
fill in. Rewrites that name a new skill or claim a new result are marked to be verified.
"""

import re

from .practice import SKILLS, find_skill
from .schemas import MatchRequest, Requirement, ReviewResult, Suggestion

_BULLETS = " \t\u2022\u25cf\u25aa\u2013\u2014*-"
_CREDIT = {"shown": 1.0, "partial": 0.5, "missing": 0.0}
_WEIGHT = {"must": 2, "nice": 1}


def fit_score(requirements: list[Requirement]) -> int | None:
    """0-100: the share of requirements shown. Must-haves count double, partial counts half."""
    total = sum(_WEIGHT[r.importance] for r in requirements)
    if not total:
        return None
    earned = sum(_WEIGHT[r.importance] * _CREDIT[r.status] for r in requirements)
    return round(100 * earned / total)


# Blanks start with a small letter, which tells them apart from text like [GitHub].
_BLANK = re.compile(r"\[[a-z][^\]\n]*\]")


def finished_lines(resume: str) -> str:
    """Leave out lines with unfilled blanks, so an empty template earns no credit."""
    return "\n".join(line for line in resume.splitlines() if not _BLANK.search(line))


def _mark_blanks(text: str) -> str:
    return re.sub(r"\[([A-Z])(?=[a-z ])", lambda m: "[" + m[1].lower(), text)


def correct_missing(requirements: list[Requirement], resume: str) -> None:
    """Models overlook skills that are plainly listed. Those are at least partly shown."""
    for r in requirements:
        if r.status != "missing":
            continue
        known = [p for name, (p, _) in SKILLS.items() if r.skill.lower() == name.lower()]
        if find_skill("|".join([re.escape(r.skill), *known]), resume):
            r.status, r.note = "partial", "Listed in your resume, but without an example of using it."


# Words that turn a rewording into a new claim.
_CLAIMS = (
    r"ensur\w+", r"improv\w+", r"enhanc\w+", r"increas\w+", r"reduc\w+", r"optimi[sz]\w+",
    r"boost\w+", r"streamlin\w+", r"reliab\w+", r"scalab\w+", r"availability", r"perform\w+",
    r"efficien\w+", r"secur\w+", r"robust", r"seamless\w*", r"led", r"lead\w*", r"manag\w+",
    r"mentor\w+", r"spearhead\w+", r"proven", r"expert\w*", r"extensive", r"strong", r"skilled",
)


def _claims_more(new: str, resume: str) -> bool:
    new = re.sub(r"\[[^\]]*\]", "", new)  # a blank claims nothing yet
    patterns = (*_CLAIMS, *(pattern for pattern, _ in SKILLS.values()))
    return any(find_skill(p, new) and not find_skill(p, resume) for p in patterns)


def _locate(resume: str, quote: str) -> re.Match | None:
    """Find a quote, allowing for the line breaks that PDF text is full of."""
    quote = quote.strip(_BULLETS + "\n")
    for candidate in (quote, quote.rstrip(".")):
        words = [re.escape(w) for w in candidate.split()]
        if words and (found := re.search(r"\s+".join(words), resume, re.IGNORECASE)):
            return found
    return None


_NUMBER = re.compile(r"\[[^\]]*\]|(?<![A-Za-z\d])\d+(?:[.,]\d+)*")


def _blank_new_numbers(text: str, resume: str) -> str:
    """Replace figures that are not in the resume with a blank to fill in."""
    known = set(re.findall(r"\d+(?:[.,]\d+)*", resume))
    return _NUMBER.sub(
        lambda m: m[0] if m[0].startswith("[") or m[0] in known else "[number]", text
    )


def check(suggestions: list[Suggestion], resume: str) -> list[Suggestion]:
    """Drop edits that do not fit the resume and make the rest safe to apply."""
    kept: list[Suggestion] = []
    taken: list[range] = []
    for s in suggestions:
        s.replacement = _mark_blanks(
            _blank_new_numbers(s.replacement.strip().lstrip(_BULLETS), resume)
        )
        if s.action == "add":
            anchor = _locate(resume, s.after) if s.after.strip() else None
            s.after, s.original, s.verify = anchor[0] if anchor else "", "", True
            if not s.replacement:
                continue
            if "[" not in s.replacement:
                s.replacement = f"{s.replacement.rstrip('.')} [where you did this and what came of it]"
        else:
            found = _locate(resume, s.original)
            if not found or any(found.start() < t.stop and t.start < found.end() for t in taken):
                continue
            s.original, s.after = found[0], ""
            if s.action == "remove":
                s.replacement, s.verify = "", False
            elif not s.replacement or s.replacement == s.original:
                continue
            else:
                s.verify = _claims_more(s.replacement, resume)
            taken.append(range(found.start(), found.end()))
        kept.append(s)
    return kept


# ---------------------------------------------------------------------------
# Practice mode: general resume advice, applied by rule
# ---------------------------------------------------------------------------

_OUTDATED = re.compile(
    r"^\W*(references? (?:are )?available|date of birth|dob\b|marital status|father'?s name|"
    r"nationality|religion|gender|hobbies|i hereby declare)",
    re.IGNORECASE,
)
_WEAK = re.compile(
    r"^(responsible for|worked on|helped (?:to |with )?|involved in|assisted (?:in|with)|"
    r"participated in)\s+",
    re.IGNORECASE,
)
_SKILLS_LINE = re.compile(r"^\W*(?:technical |key )?skills\b.*$", re.IGNORECASE | re.MULTILINE)


def practice_review(req: MatchRequest) -> ReviewResult:
    resume, out, unmeasured = req.background, [], 0
    for raw in resume.splitlines():
        line = raw.strip(_BULLETS)
        if _OUTDATED.match(line):
            out.append(Suggestion(
                action="remove", original=line,
                reason="Employers do not need this, and it takes space from your work.",
            ))
        elif weak := _WEAK.match(line):
            out.append(Suggestion(
                action="modify", original=line,
                replacement=f"[built, led or improved] {line[weak.end():]}",
                reason=f"\u201c{weak[1].strip().capitalize()}\u201d hides what you did. Start with the action.",
            ))
        elif len(line.split()) >= 7 and not re.search(r"\d", line) and unmeasured < 3:
            unmeasured += 1
            out.append(Suggestion(
                action="modify", original=line,
                replacement=f"{line.rstrip('.')}, [result, such as time saved or users served]",
                reason="Say what changed because of this work, with a number if you have one.",
            ))
    skills_line = _SKILLS_LINE.search(resume)
    missing = [
        skill for skill, (pattern, topic) in SKILLS.items()
        if topic != "Behavioural" and find_skill(pattern, req.jd) and not find_skill(pattern, resume)
    ]
    for skill in missing[:4]:
        out.append(Suggestion(
            action="add", after=skills_line[0] if skills_line else "",
            replacement=f"{skill}: [where you used it and what you achieved]",
            reason=f"The job asks for {skill} and your resume does not mention it.",
        ))
    return ReviewResult(suggestions=out)
