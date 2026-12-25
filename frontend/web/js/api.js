// Returns the response, or throws an Error with a message worth showing.
async function send(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('Cannot reach the server. Is it still running?');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = Array.isArray(body.detail) ? body.detail[0]?.msg : body.detail;
    throw new Error(detail || `The server returned an error (${response.status}).`);
  }
  return response;
}

const request = async (path, options) => (await send(path, options)).json();

const json = (data) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});
const post = (path, data) => request(path, json(data));

export const api = {
  config: () => request('/api/config'),
  questions: (data) => post('/api/generate-questions', data),
  followUp: (data) => post('/api/follow-up', data),
  review: (data) => post('/api/resume-review', data),
  async resumeDocx(text) {
    const response = await send('/api/resume-docx', json({ text }));
    return response.blob();
  },
  match: (data) => post('/api/match', data),
  evaluate: (data) => post('/api/evaluate', data),
  resume(file) {
    const form = new FormData();
    form.append('file', file);
    return request('/api/resume', { method: 'POST', body: form });
  },
  transcribe(blob) {
    const form = new FormData();
    form.append('audio', blob, blob.type.includes('mp4') ? 'answer.mp4' : 'answer.webm');
    return request('/api/transcribe', { method: 'POST', body: form });
  },
};
