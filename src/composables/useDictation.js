import { onBeforeUnmount, ref } from 'vue';

/**
 * Dictate into a text ref using the browser's ON-DEVICE speech recognition only (ADR-014).
 * Never fall back to the browser's default recognizer: it sends audio to the vendor's servers,
 * outside the PHI filter.
 */
export function useDictation(text, { onText } = {}) {
  const Impl = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const supported = typeof Impl?.available === 'function' && typeof Impl?.install === 'function';
  const listening = ref(false);
  const preparing = ref(false);
  const error = ref('');
  let recognition = null;
  let disposed = false;
  let attempt = 0; // bumped by stop, so a start still waiting on the model download is dropped

  const lang = () => navigator.language || 'en-US';

  async function ensureLocalModel() {
    const options = { langs: [lang()], processLocally: true };
    const status = await Impl.available(options);
    if (status === 'available') return true;
    if (status !== 'downloadable' && status !== 'downloading') return false;
    return !!(await Impl.install(options));
  }

  function begin() {
    const r = new Impl();
    if (!('processLocally' in r)) {
      error.value = 'This browser cannot transcribe on your device.';
      return;
    }
    r.processLocally = true;
    r.lang = lang();
    r.interimResults = true;
    r.continuous = true;
    const typed = text.value.trimEnd();
    const base = typed ? `${typed} ` : '';
    r.onresult = (event) => {
      const heard = Array.from(event.results, (x) => x[0].transcript).join('').replace(/\s+/g, ' ').trimStart();
      text.value = base + heard;
      onText?.();
    };
    r.onerror = (event) => {
      if (event.error === 'aborted') return;
      error.value = {
        'not-allowed': "Microphone access is blocked. Allow it in your browser's site settings.",
        'service-not-allowed': 'On-device speech is not allowed in this browser.',
        'no-speech': 'No speech heard. Try again.',
        'audio-capture': 'No microphone found.',
        'language-not-supported': `On-device dictation is not available for ${lang()}.`,
      }[event.error] || 'Dictation stopped.';
    };
    r.onend = () => {
      if (recognition !== r) return;
      recognition = null;
      listening.value = false;
    };
    recognition = r;
    try {
      r.start();
      listening.value = true;
    } catch {
      recognition = null;
      error.value = 'Dictation could not start.';
    }
  }

  /** Discard pending results too, so late words cannot refill a box that was just sent. */
  function cancel() {
    attempt += 1;
    const r = recognition;
    recognition = null;
    listening.value = false;
    if (!r) return;
    r.onresult = null;
    try { r.abort(); } catch { /* already stopped */ }
  }

  async function toggle() {
    if (listening.value) {
      try { recognition?.stop(); } catch { /* already stopped */ }
      return;
    }
    if (preparing.value) return;
    error.value = '';
    if (!supported) {
      error.value = 'Dictation needs a browser with on-device speech (recent desktop Chrome), so audio stays on your computer.';
      return;
    }
    attempt += 1;
    const mine = attempt;
    preparing.value = true;
    let ready = false;
    try { ready = await ensureLocalModel(); } catch { /* reported below */ }
    preparing.value = false;
    if (disposed || mine !== attempt) return;
    if (!ready) {
      error.value = `On-device dictation is not available for ${lang()} in this browser.`;
      return;
    }
    begin();
  }

  onBeforeUnmount(() => {
    disposed = true;
    cancel();
  });

  return { listening, preparing, error, toggle, cancel };
}
