// Tiny DOM helper. Text is always inserted as text nodes, so answers, job
// descriptions and AI output can never be interpreted as HTML.

const SVG_TAGS = new Set(['svg', 'path', 'circle', 'line', 'g', 'text', 'rect', 'polyline', 'polygon', 'ellipse']);

export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const isSvg = SVG_TAGS.has(tag);
  const el = isSvg
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  if (classes.length) el.setAttribute('class', classes.join(' '));
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [p, v] of Object.entries(value)) el.style.setProperty(p, v);
    else if (!isSvg && (key === 'value' || key === 'checked')) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

// Resolves true if the person confirms.
export function ask(title, body, yes, no = 'Cancel') {
  return new Promise((resolve) => {
    const dialog = h('dialog', { 'aria-label': title },
      h('h2', {}, title), h('p', {}, body),
      h('div.row', {},
        h('button.btn.primary', { type: 'button', onclick: () => dialog.close('yes') }, yes),
        h('button.btn', { type: 'button', onclick: () => dialog.close('no') }, no)));
    dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'yes'); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
