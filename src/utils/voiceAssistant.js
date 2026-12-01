// src/utils/voiceAssistant.js
// Utilidad híbrida de Voz para Almacén (Síntesis de voz en español + Reconocimiento de comandos Sí / No)

let activeRecognition = null;

/**
 * Verifica si el navegador soporta síntesis de voz (hablar)
 */
export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Verifica si el navegador soporta reconocimiento de voz (escuchar micrófono)
 */
export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * Selecciona la mejor voz en español disponible en el dispositivo
 */
function pickSpanishVoice() {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (voices.length === 0) return null;

  return (
    voices.find((v) => v.lang && v.lang.toLowerCase() === 'es-mx') ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('es-419')) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('es-us')) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('es')) ||
    null
  );
}

/**
 * Detiene cualquier locución en curso
 */
export function stopSpeaking() {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignorar
    }
  }
}

/**
 * Habla un texto en voz alta en español
 */
export function speakText(text, { rate = 1.05, onEnd = null, onError = null } = {}) {
  if (!isSpeechSynthesisSupported() || !text) {
    if (onEnd) onEnd();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text));
    utterance.lang = 'es-MX';
    utterance.rate = rate;
    utterance.pitch = 1.0;

    const voice = pickSpanishVoice();
    if (voice) {
      utterance.voice = voice;
    }

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (onEnd) onEnd();
    };

    utterance.onend = done;
    utterance.onerror = (err) => {
      if (onError) onError(err);
      done();
    };

    window.speechSynthesis.speak(utterance);
  } catch (err) {
    if (onError) onError(err);
    if (onEnd) onEnd();
  }
}

/**
 * Interpreta una frase hablada en español como intención de almacén:
 * 'YES' | 'NO' | 'REPEAT' | 'STOP' | 'UNKNOWN'
 */
export function parseVoiceCommand(rawTranscript = '') {
  const normalized = String(rawTranscript || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (!normalized) return 'UNKNOWN';

  // Comandos negativos / cambio de posición (prioridad si dice "no")
  const noPatterns = [
    /\bno\b/,
    /\bcambiar\b/,
    /\bcambio\b/,
    /\bincorrecto\b/,
    /\bincorrecta\b/,
    /\bmal\b/,
    /\bmover\b/,
    /\bdiferente\b/,
    /\bmodificar\b/,
    /\bcorregir\b/,
    /\bfalta\b/
  ];
  if (noPatterns.some((rx) => rx.test(normalized))) {
    return 'NO';
  }

  // Comandos afirmativos / confirmar
  const yesPatterns = [
    /\bsi\b/,
    /\bcorrecto\b/,
    /\bcorrecta\b/,
    /\bbien\b/,
    /\bok\b/,
    /\bokey\b/,
    /\blisto\b/,
    /\bsiguiente\b/,
    /\badelante\b/,
    /\bconfirmar\b/,
    /\bconfirmado\b/,
    /\bexacto\b/,
    /\bafirmativo\b/,
    /\basi es\b/,
    /\bclaro\b/
  ];
  if (yesPatterns.some((rx) => rx.test(normalized))) {
    return 'YES';
  }

  // Repetir
  if (/\brepetir\b|\brepite\b|\botra vez\b|\bque dijiste\b/.test(normalized)) {
    return 'REPEAT';
  }

  // Detener / salir
  if (/\bdetener\b|\bparar\b|\bpausar\b|\bsalir\b|\bcancelar\b/.test(normalized)) {
    return 'STOP';
  }

  return 'UNKNOWN';
}

/**
 * Detiene el micrófono si está activo
 */
export function stopListening() {
  if (activeRecognition) {
    try {
      activeRecognition.onresult = null;
      activeRecognition.onerror = null;
      activeRecognition.onend = null;
      activeRecognition.abort();
    } catch {
      // ignorar
    }
    activeRecognition = null;
  }
}

/**
 * Inicia una sesión corta de escucha por micrófono (Sí / No / Repetir)
 */
export function startListening({ onCommand, onError, onEnd } = {}) {
  stopListening();

  if (!isSpeechRecognitionSupported()) {
    if (onError) onError('unsupported');
    if (onEnd) onEnd();
    return false;
  }

  try {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = 'es-MX';
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 3;

    activeRecognition = rec;

    rec.onresult = (event) => {
      let bestTranscript = '';
      let detectedIntent = 'UNKNOWN';

      const results = event.results?.[0];
      if (results) {
        for (let i = 0; i < results.length; i++) {
          const text = results[i]?.transcript || '';
          if (!bestTranscript) bestTranscript = text;
          const intent = parseVoiceCommand(text);
          if (intent !== 'UNKNOWN') {
            detectedIntent = intent;
            bestTranscript = text;
            break;
          }
        }
      }

      if (onCommand) {
        onCommand(detectedIntent, bestTranscript);
      }
    };

    rec.onerror = (event) => {
      if (onError) onError(event?.error || 'error');
    };

    rec.onend = () => {
      if (activeRecognition === rec) {
        activeRecognition = null;
      }
      if (onEnd) onEnd();
    };

    rec.start();
    return true;
  } catch (err) {
    if (onError) onError(err?.message || 'error');
    if (onEnd) onEnd();
    return false;
  }
}

/**
 * Orden natural alfanumérico (ej. Espacio 2 antes que Espacio 10)
 */
export function naturalCompare(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'es', {
    numeric: true,
    sensitivity: 'base'
  });
}
