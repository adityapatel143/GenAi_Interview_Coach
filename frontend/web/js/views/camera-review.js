// Watching an answer back, with what was measured beside it.

import { api } from '../api.js';
import { KINDS, pick } from '../camera-metrics.js';
import { dropClip, getClip } from '../clips.js';
import { h, toast } from '../dom.js';
import { icon, iconButton } from '../icons.js';
import { goesTo, isLocal } from '../provider.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function player(clip) {
  const video = h('video', { controls: true, playsinline: true, preload: 'metadata', src: clip.url });
  // Browsers write WebM without a length, which breaks seeking until the end is read once.
  video.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(video.duration)) return;
    video.addEventListener('timeupdate', () => { video.currentTime = 0; }, { once: true });
    video.currentTime = 1e9;
  }, { once: true });
  return video;
}

function item(record, question, { config, save }) {
  const aiComments = config.mode === 'ai' && config.vision;
  const box = h('div.film');
  let busy = false;

  async function comment() {
    const clip = getClip(record.id);
    busy = true;
    render();
    try {
      const { comments } = await api.cameraComments({ frames: pick(clip.frames, 6), question, notes: record.report?.notes ?? [] });
      record.comments = comments;
      save();
    } catch (error) { toast(error.message); }
    busy = false;
    render();
  }

  let video = null;
  function render() {
    const clip = getClip(record.id);
    video ??= clip && player(clip);
    const { report } = record;
    const jump = (at) => { video.currentTime = Math.max(0, at - 1); video.play(); };
    box.replaceChildren(...[
      clip ? video : h('p.note', {}, 'The video was deleted when the page was closed or reloaded. The notes are kept.'),
      h('div', {},
        report && report.facing !== null && h('p', {}, h('b', {}, `Facing the screen ${report.facing}% of the time`)),
        report ? h('ul.plain', {}, report.notes.map((n) => h('li', {}, n))) : h('p.note', {}, 'This answer was too short to measure, or face tracking was not ready.'),
        report?.moments.length > 0 && h('ul.moments', {}, report.moments.map((m) => h('li', {},
          clip ? h('button.link', { type: 'button', onclick: () => jump(m.at) }, clock(m.at)) : h('b', {}, clock(m.at)),
          ` ${KINDS[m.kind]} for ${m.seconds} seconds`))),
        record.comments && h('div', {}, h('h4', {}, 'AI comments'), h('ul.plain', {}, record.comments.map((c) => h('li', {}, h('b', {}, `${c.topic}: `), c.note)))),
        clip && h('div.row', {},
          aiComments && !record.comments && clip.frames.length > 0 && iconButton('btn.gold', 'sparkles', busy ? 'Looking…' : 'Get AI comments', { disabled: busy, onclick: comment }),
          h('a.btn', { href: clip.url, download: `answer.${clip.type.includes('mp4') ? 'mp4' : 'webm'}` }, icon('download'), 'Save video'),
          iconButton('btn.quiet', 'trash-2', 'Delete', { onclick: () => { dropClip(record.id); record.deleted = true; save(); box.remove(); } })),
        clip && aiComments && !record.comments && h('p.note', {}, isLocal(config)
          ? 'AI comments use a few still pictures of you. They are not sent anywhere.'
          : `With AI comments, ${Math.min(6, clip.frames.length)} still pictures of you are ${goesTo(config)}. The video itself is never sent.`)),
    ].filter(Boolean));
  }
  render();
  return box;
}

export function cameraReview(question, answer, options) {
  const records = (answer.camera ?? []).filter((r) => !r.deleted);
  if (!records.length) return null;
  return h('section.films', {},
    h('h3', {}, icon('video'), 'On camera'),
    h('p.note', {}, 'Only you can see this, and it does not affect your score. Direction is an estimate, because people look at the screen rather than the lens.'),
    records.map((r) => item(r, question, options)));
}
