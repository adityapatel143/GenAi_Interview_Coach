import { h, toast } from '../dom.js';
import { api } from '../api.js';
import { wordCount } from '../analysis.js';
import { store } from '../store.js';
import { createSession } from '../session.js';
import { matchPanel } from './match.js';

const ROLES = {
  'GenAI engineer': 'GenAI Engineer. Build LLM applications with RAG, prompt engineering and agents. Python, FastAPI, vector databases, evaluation of LLM output, deployment on AWS with Docker.',
  'Python backend': 'Backend Python Developer. Design REST APIs with FastAPI, PostgreSQL and Redis. Write tested, maintainable services, tune SQL queries, deploy with Docker and CI/CD.',
  'React frontend': 'Frontend Developer. Build accessible, fast interfaces with React and TypeScript. Work with REST APIs, state management, performance profiling and automated tests.',
  'Data analyst': 'Data Analyst. Write SQL against a data warehouse, build dashboards, analyse experiments with Python and pandas, and explain findings to non-technical colleagues.',
  'ML engineer': 'Machine Learning Engineer. Train, deploy and monitor models in production. Python, PyTorch, scikit-learn, feature pipelines, MLOps, experiment design.',
  'DevOps engineer': 'DevOps Engineer. Run Kubernetes on AWS, manage infrastructure with Terraform, own CI/CD pipelines, monitoring, incident response and cloud cost.',
};

const DEFAULTS = {
  jd: '', background: '', resumeName: '', level: 'intermediate', count: 5, type: 'mixed',
  minutes: 2, coaching: 'coach', followUps: 3, style: 'neutral',
};

const MAX_RESUME_BYTES = 5 * 1024 * 1024;

// Upload by button or drag and drop. The extracted text stays visible and editable.
function resumeField(setup, background, mode, changed) {
  const input = h('input', {
    type: 'file', id: 'resume', accept: '.pdf,.docx,.txt,.md', 'aria-describedby': 'resume-note',
    onchange: () => { if (input.files[0]) upload(input.files[0]); input.value = ''; },
  });
  const status = h('div.drop-status', { role: 'status' });
  const details = h('details', {}, h('summary', {}, 'Paste or edit the text'), background);
  const box = h('div.resume', {},
    h('p.field', {}, 'Your resume ', h('span.optional', {}, 'optional')),
    h('div.drop', {
      ondragover: (e) => { e.preventDefault(); box.classList.add('over'); },
      ondragleave: () => box.classList.remove('over'),
      ondrop: (e) => {
        e.preventDefault();
        box.classList.remove('over');
        if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
      },
    }, status, input),
    h('p.note', { id: 'resume-note' }, mode === 'ai'
      ? 'Some questions will be about your own projects. Emails and most phone numbers are removed, and the rest is sent to OpenAI when you start.'
      : 'Used to pick topics that match your skills. It stays on this computer.'),
    details);

  function show() {
    const loaded = setup.resumeName && setup.background;
    status.replaceChildren(...(loaded
      ? [h('span.file', {}, h('b', {}, setup.resumeName), ` ${wordCount(setup.background)} words${setup.resumeEdited ? ', edited here' : ' read'}`),
        h('span.file-actions', {},
          h('label.link', { for: 'resume' }, 'Replace'),
          h('button.link', {
            type: 'button', onclick: () => {
              setup.background = background.value = setup.resumeName = '';
              setup.resumeEdited = false;
              changed();
              store.saveSetup(setup);
              show();
            },
          }, 'Remove'))]
      : [h('label.btn', { for: 'resume' }, 'Upload resume'),
        h('span', {}, 'or drop it here. PDF, Word or text, up to 5 MB.')]));
  }

  async function upload(file) {
    if (box.dataset.busy) return;
    if (file.size > MAX_RESUME_BYTES) { toast('This file is larger than 5 MB.'); return; }
    box.dataset.busy = 'true';
    status.replaceChildren(h('span', {}, `Reading ${file.name}…`));
    try {
      const { text } = await api.resume(file);
      setup.background = background.value = text;
      setup.resumeName = file.name;
      setup.resumeEdited = false;
      changed();
      store.saveSetup(setup);
    } catch (error) {
      toast(error.message); // Any earlier resume is kept.
    }
    delete box.dataset.busy;
    show();
  }

  show();
  details.open = Boolean(setup.background && !setup.resumeName);
  return {
    box,
    refresh: show,
    isBusy: () => Boolean(box.dataset.busy),
    showText: () => { details.open = true; background.scrollIntoView({ block: 'center' }); background.focus(); },
  };
}

export function setupView(app) {
  const setup = { ...DEFAULTS, ...store.setup() };
  if (typeof setup.followUps === 'boolean') setup.followUps = setup.followUps ? 3 : 0; // older format
  const resumable = store.current();

  const jd = h('textarea', {
    id: 'jd', rows: 7, maxlength: 20000, value: setup.jd,
    'aria-describedby': 'jd-note',
    placeholder: 'Paste the job post here: the role, the skills they want and what the company does.',
    oninput: () => { setup.jd = jd.value; markChip(); match.reset(); },
  });
  const background = h('textarea', {
    id: 'background', rows: 7, maxlength: 20000, value: setup.background, 'aria-label': 'Resume text',
    placeholder: 'Paste your resume or a few lines about your projects.',
    oninput: () => { setup.background = background.value; setup.resumeEdited = true; resume.refresh(); match.edited(); },
  });
  const resume = resumeField(setup, background, app.config.mode, () => match.reset());
  const match = matchPanel({
    setup,
    mode: app.config.mode,
    isBusy: resume.isBusy,
    showText: resume.showText,
    setText: (text) => {
      setup.background = background.value = text;
      setup.resumeEdited = true;
      resume.refresh();
    },
    practise: (focus) => begin(focus),
  });

  const chips = Object.entries(ROLES).map(([name, text]) => h('button.chip', {
    type: 'button', onclick: () => { jd.value = setup.jd = text; markChip(); match.reset(); },
  }, name));
  const markChip = () => Object.values(ROLES).forEach((text, i) =>
    chips[i].setAttribute('aria-pressed', String(setup.jd === text)));

  const summary = h('p.plan-text');
  const describe = () => {
    const time = setup.minutes ? `Up to ${setup.count * setup.minutes} minutes` : 'No time limit';
    const kind = { mixed: 'a mix of questions', technical: 'technical questions', behavioural: 'behavioural questions', system_design: 'system design' }[setup.type];
    const flow = setup.coaching === 'coach'
      ? 'You get feedback after every answer and can try again on the spot.'
      : 'No feedback until the end. When time runs out, your answer is sent as it stands.';
    summary.textContent = `${time}, ${kind}. ${flow}`;
  };

  // A radio group that looks like a segmented control.
  const choice = (label, key, options) => h('fieldset.choice', {},
    h('legend', {}, label),
    h('div.segments', {}, Object.entries(options).map(([value, text]) => h('label', {},
      h('input', {
        type: 'radio', name: key, value, checked: String(setup[key]) === value,
        onchange: () => { setup[key] = typeof DEFAULTS[key] === 'number' ? Number(value) : value; describe(); },
      }),
      h('span', {}, text)))));

  const countLabel = h('output', { for: 'count' }, String(setup.count));
  const start = h('button.btn.primary.big', { type: 'submit' }, 'Start interview');

  async function begin(focus = []) {
    if (start.disabled) return;
    if (resume.isBusy()) { toast('Still reading your resume. One moment.'); return; }
    if (!setup.jd.trim()) { toast('Paste a job description or pick an example first.'); jd.focus(); return; }
    store.saveSetup(setup);
    start.disabled = true;
    start.textContent = 'Preparing your questions…';
    try {
      const asked = store.history().slice(0, 5).flatMap((s) => s.questions.map((q) => q.question));
      const { match: _m, review: _r, ...chosen } = setup; // the report need not keep a copy
      const session = await createSession(chosen, app.config.mode, { focus, avoid: asked.slice(0, 40) });
      app.go('interview', { session });
    } catch (error) {
      toast(error.message);
      start.disabled = false;
      start.textContent = 'Start interview';
    }
  }

  const form = h('form.setup', {
    onsubmit: (event) => { event.preventDefault(); begin(); },
  },
  h('section', {},
    h('label.field', { for: 'jd' }, 'Job description'),
    h('p.note', { id: 'jd-note' }, 'Copy the whole job post and paste it in this box. Any role works.'),
    jd,
    h('p.note.examples', {}, 'No job post yet? Start from an example and edit it:'),
    h('div.chips', {}, chips),
    resume.box,
    match.button),
  h('section.options', {},
    choice('Experience', 'level', { fresher: 'New graduate', beginner: '0–1 year', intermediate: '2–4 years', expert: '5+ years' }),
    choice('Questions', 'type', { mixed: 'Mixed', technical: 'Technical', behavioural: 'Behavioural', system_design: 'System design' }),
    choice('Feedback', 'coaching', { coach: 'After each answer', real: 'At the end, like a real interview' }),
    choice('Time per question', 'minutes', { 0: 'No limit', 1: '1 min', 2: '2 min', 3: '3 min', 5: '5 min' }),
    app.config.mode === 'ai' && choice('Interviewer', 'style', { friendly: 'Friendly', neutral: 'Neutral', tough: 'Tough' }),
    h('div.choice', {},
      h('label.legend', { for: 'count' }, 'Number of questions ', countLabel),
      h('input', {
        type: 'range', id: 'count', min: 1, max: 10, value: setup.count,
        oninput: (e) => { setup.count = Number(e.target.value); countLabel.textContent = e.target.value; describe(); },
      })),
    choice('Follow-up questions', 'followUps', { 0: 'Off', 1: 'One', 3: 'A conversation, up to three' })),
  match.panel,
  h('div.plan', {}, summary, start));

  describe();
  markChip();
  return {
    el: h('div.page', {},
      h('h1', {}, 'Practise the interview before the interview'),
      h('p.lede', {}, 'Answer out loud. See what you covered, what you missed, and how you came across.'),
      resumable && h('div.banner', {},
        h('span', {}, `You have an interview in progress, at question ${resumable.current + 1} of ${resumable.questions.length}.`),
        h('button.btn', { type: 'button', onclick: () => app.go('interview', { session: resumable }) }, 'Resume')),
      app.config.mode === 'practice' && h('div.banner.quiet', {},
        h('span', {}, 'Practice mode: questions come from a built-in bank, and scoring checks for key points rather than judging meaning. Add an OpenAI key to .env for tailored questions and real AI feedback.')),
      form),
  };
}
