// Who runs the AI, as set by LLM_PROVIDER on the server, in words for the page.

const PLACES = {
  openai: 'sent to OpenAI',
  'this-computer': 'read by an AI on this computer and not sent anywhere',
  'ollama-server': 'sent to your Ollama server',
  'ollama-cloud': 'sent to Ollama\u2019s cloud',
};
export const isLocal = (config) => config.destination === 'this-computer';
export const goesTo = (config) => PLACES[config.destination] ?? PLACES.openai;
