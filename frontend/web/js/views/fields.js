// The pieces shared by the interview setup and the resume page.

import { api } from '../api.js';
import { wordCount } from '../analysis.js';
import { h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { goesTo, isLocal } from '../provider.js';
import { createSession } from '../session.js';
import { allowSpeech, hush, interviewer, interviewers, onVoices, speak } from '../speech.js';
import { store } from '../store.js';

export const ROLES = {
  'Campus placement': 'Graduate Software Engineer, campus placement. Programming in Python or Java, data structures, SQL databases, REST APIs, problem solving, teamwork and communication. College projects and internships welcome.',
  Internship: 'Software Engineering Intern. Basic Python or JavaScript, Git, SQL, eagerness to learn, clear communication, and one or two personal or college projects.',
  'GenAI engineer': 'GenAI Engineer. Build LLM applications with RAG, prompt engineering and agents. Python, FastAPI, vector databases, evaluation of LLM output, deployment on AWS with Docker.',
  'Python backend': 'Backend Python Developer. Design REST APIs with FastAPI, PostgreSQL and Redis. Write tested, maintainable services, tune SQL queries, deploy with Docker and CI/CD.',
  'React frontend': 'Frontend Developer. Build accessible, fast interfaces with React and TypeScript. Work with REST APIs, state management, performance profiling and automated tests.',
  'Data analyst': 'Data Analyst. Write SQL against a data warehouse, build dashboards, analyse experiments with Python and pandas, and explain findings to non-technical colleagues.',
  'ML engineer': 'Machine Learning Engineer. Train, deploy and monitor models in production. Python, PyTorch, scikit-learn, feature pipelines, MLOps, experiment design.',
  'DevOps engineer': 'DevOps Engineer. Run Kubernetes on AWS, manage infrastructure with Terraform, own CI/CD pipelines, monitoring, incident response and cloud cost.',
};

export const DEFAULTS = {
  jd: '', background: '', resumeName: '', level: 'fresher', count: 5, type: 'mixed',
  minutes: 2, followUps: 3, style: 'neutral', camera: 'off',
};

export function loadSetup() {
  const setup = { ...DEFAULTS, ...store.setup() };
  if (typeof setup.followUps === 'boolean') setup.followUps = setup.followUps ? 3 : 0; // older format
  return setup;
}

// Creates the interview and opens it. Throws an Error worth showing.
export async function launch(app, setup, focus = []) {
  hush();
  allowSpeech();
  store.saveSetup(setup);
  const asked = store.history().slice(0, 5).flatMap((s) => s.questions.map((q) => q.question));
  const { match: _m, review: _r, ...chosen } = setup; // the report need not keep a copy
  const session = await createSession(chosen, app.config.mode, { focus, avoid: asked.slice(0, 40) });
  app.go('interview', { session });
}

export function jobField(setup, changed = () => {}) {
  const jd = h('textarea', {
    id: 'jd', rows: 7, maxlength: 20000, value: setup.jd, 'aria-describedby': 'jd-note',
    placeholder: 'Paste the job post here: the role, the skills they want and what the company does.',
    oninput: () => { setup.jd = jd.value; mark(); changed(); },
  });
  const chips = Object.entries(ROLES).map(([name, text]) => h('button.chip', {
    type: 'button', onclick: () => { jd.value = setup.jd = text; mark(); changed(); },
  }, name));
  const mark = () => Object.values(ROLES).forEach((text, i) => chips[i].setAttribute('aria-pressed', String(setup.jd === text)));
  mark();
  return {
    input: jd,
    box: h('div.job', {},
      h('label.field', { for: 'jd' }, icon('briefcase'), 'Job description'),
      h('p.note', { id: 'jd-note' }, 'Copy the whole job post and paste it here. Any role works.'),
      jd,
      h('p.note.examples', {}, 'No job post yet? Start from an example and edit it:'),
      h('div.chips', {}, chips)),
  };
}

// A radio group shown as tiles: { value: 'Label' } or { value: ['icon', 'Label', 'More'] }.
export const choice = (setup, name, label, key, options, changed = () => {}) => h('fieldset.choice', {},
  h('legend', {}, icon(name), label),
  h('div.segments', {}, Object.entries(options).map(([value, option]) => {
    const [mark, text, more] = Array.isArray(option) ? option : [null, option];
    return h('label', {},
      h('input', {
        type: 'radio', name: key, value, checked: String(setup[key]) === value,
        onchange: () => { setup[key] = typeof DEFAULTS[key] === 'number' ? Number(value) : value; changed(); },
      }),
      h('span', { class: more ? 'tile' : '' }, mark && icon(mark), h('b', {}, text), more && h('small', {}, more)));
  })));

const MAX_RESUME_BYTES = 5 * 1024 * 1024;

// Upload by button or drag and drop. The extracted text stays visible and editable.
export function resumeField(setup, config, { changed = () => {}, typed = () => {} } = {}) {
  const background = h('textarea', {
    id: 'background', rows: 8, maxlength: 20000, value: setup.background, 'aria-label': 'Resume text',
    placeholder: 'Paste your resume or a few lines about your projects.',
    oninput: () => { setup.background = background.value; setup.resumeEdited = true; show(); typed(); },
  });
  const input = h('input', {
    type: 'file', id: 'resume', accept: '.pdf,.docx,.txt,.md', 'aria-describedby': 'resume-note',
    onchange: () => { if (input.files[0]) upload(input.files[0]); input.value = ''; },
  });
  const status = h('div.drop-status', { role: 'status' });
  const details = h('details', {}, h('summary', {}, 'Paste or edit the text'), background);
  const box = h('div.resume', {},
    h('p.field', {}, icon('file-text'), 'Your resume'),
    h('div.drop', {
      ondragover: (e) => { e.preventDefault(); box.classList.add('over'); },
      ondragleave: () => box.classList.remove('over'),
      ondrop: (e) => {
        e.preventDefault();
        box.classList.remove('over');
        if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
      },
    }, status, input),
    h('p.note', { id: 'resume-note' }, config.mode === 'ai'
      ? `Emails and most phone numbers are removed. ${isLocal(config) ? 'The rest is' : 'Then the rest is'} ${goesTo(config)}.`
      : 'Used to pick topics that match your skills. It stays on this computer.'),
    details);

  function show() {
    const loaded = setup.resumeName && setup.background;
    status.replaceChildren(...(loaded
      ? [icon('file-text', 'file-icon'), h('span.file', {}, h('b', {}, setup.resumeName), ` ${wordCount(setup.background)} words${setup.resumeEdited ? ', edited here' : ' read'}`),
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
      : [h('label.btn', { for: 'resume' }, icon('upload'), 'Upload resume'),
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
    setText: (text) => { setup.background = background.value = text; setup.resumeEdited = true; show(); },
    isBusy: () => Boolean(box.dataset.busy),
    showText: () => { details.open = true; background.scrollIntoView({ block: 'center' }); background.focus(); },
  };
}

// Who asks the questions. Each character has its own voice, and Play lets you hear it first.
export function voicePicker() {
  const box = h('fieldset.choice.voices');
  let playing = null; // { id } of the sample being played; a new object for each play

  function play(character) {
    if (playing?.id === character.id) { setPlaying(null); hush(); return; }
    choose(character.id); // listening to someone picks them; anything else is a surprise later
    const mine = { id: character.id };
    setPlaying(mine);
    speak(`Hello, I'm ${character.name}. I'll be your interviewer today. Take your time, and tell me about a project you enjoyed.`, character.id,
      (played) => {
        if (playing !== mine) return; // stopped, or another sample took over
        setPlaying(null);
        if (!played) toast('This browser did not play the voice. Check your sound, or use Chrome, Edge or Safari.');
      });
  }

  function choose(value) {
    store.setMuted(value === 'none');
    if (value !== 'none') store.setCharacter(value);
    box.querySelector(`input[value="${value}"]`).checked = true;
  }

  function setPlaying(next) {
    playing = next;
    for (const button of box.querySelectorAll('.play')) {
      const on = button.dataset.id === playing?.id;
      button.replaceChildren(icon(on ? 'square' : 'play'), on ? 'Stop' : 'Play');
      button.setAttribute('aria-label', `${on ? 'Stop' : 'Hear'} ${button.dataset.name}`);
    }
  }

  function option(value, checked, ...content) {
    return h('label', {}, h('input', {
      type: 'radio', name: 'character', value, checked,
      onchange: () => {
        choose(value);
        hush();
        setPlaying(null);
      },
    }), h('span', {}, content));
  }

  function show() {
    const cast = interviewers();
    const muted = store.muted();
    const chosen = interviewer(store.character())?.id; // someone else if theirs is not on this computer
    box.replaceChildren(h('legend', {}, icon('volume-2'), 'Who should interview you?'),
      h('div.cast', {},
        cast.map((c) => h('div.person', {},
          option(c.id, !muted && c.id === chosen, h('i.face', {}, c.name[0]), h('b', {}, c.name), h('small', {}, c.manner, c.accent && [h('br'), `${c.accent} accent`])),
          h('button.play', {
            type: 'button', 'data-id': c.id, 'data-name': c.name, onclick: () => play(c),
          }))),
        h('div.person', {}, option('none', muted, h('i.face.off', {}, icon('volume-x')), h('b', {}, 'No voice'), h('small', {}, 'Read the questions yourself')))),
      !cast.length ? h('p.note.under', {}, 'No English voices were found on this device yet.') : '');
    setPlaying(playing);
  }

  show();
  const stop = onVoices(show);
  return { box, stop, quiet: () => { setPlaying(null); hush(); } };
}

