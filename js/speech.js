/* ==========================================================================
   DARWIN — SPEECH
   Voice picker favors the best-quality English voice, whether US or UK.
   Falls back gracefully to any English variant, then to browser default.
   ========================================================================== */

   const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

   let voices = [];
   let voicesReady = false;
   let voicesReadyCallbacks = [];
   
   /* ---- Voice loading (Safari/Chrome are async about this) ---- */
   export function initVoices() {
     if (!synth) return;
   
     loadVoices();
   
     if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices);
   
     // Aggressive retry schedule — browsers populate at wildly different times.
     [250, 500, 1000, 2000, 3500].forEach((ms) => setTimeout(loadVoices, ms));
   }
   
   function loadVoices() {
     if (!synth) return voices;
     const list = synth.getVoices() || [];
     if (list.length) {
       voices = list;
       if (!voicesReady) {
         voicesReady = true;
         const cbs = voicesReadyCallbacks.splice(0);
         cbs.forEach((cb) => { try { cb(voices); } catch (_) {} });
       }
     }
     return voices;
   }
   
   /* Resolve immediately if voices are ready, otherwise wait until they are
      (or until `timeoutMs` elapses — then resolve with whatever we have). */
   function waitForVoices(timeoutMs = 1500) {
     if (voices.length) return Promise.resolve(voices);
     loadVoices();
     if (voices.length) return Promise.resolve(voices);
   
     return new Promise((resolve) => {
       let done = false;
       const finish = () => {
         if (done) return;
         done = true;
         // Prune the callback so a late voiceschanged event doesn't call
         // a resolved promise's callback again.
         const idx = voicesReadyCallbacks.indexOf(finish);
         if (idx !== -1) voicesReadyCallbacks.splice(idx, 1);
         resolve(voices);
       };
   
       voicesReadyCallbacks.push(finish);
       setTimeout(finish, timeoutMs);
     });
   }
   
   /* ---- Language heuristic (decides en vs pt) ---- */
   function langPrefix(text) {
     const t = (text || '').toLowerCase();
     const pt = (t.match(/\b(o|a|os|as|um|uma|de|do|da|que|e|é|para|com|não|em|isso|me|eu|você|está)\b/g) || []).length;
     const en = (t.match(/\b(the|a|an|is|are|was|were|to|of|and|in|for|with|not|this|that|i|you|it|my)\b/g) || []).length;
     return pt > en ? 'pt' : 'en';
   }
   
   /* ---- Quality names that don't contain the "premium" keywords ---- */
   const PREMIUM_NAMES = [
     // macOS / iOS
     'samantha', 'daniel', 'karen', 'serena', 'moira', 'tessa',
     'ava', 'allison', 'susan', 'tom', 'alex',
     // Android / Chrome OS
     'aria', 'jenny', 'guy', 'michelle', 'eric', 'christopher',
   ];
   
   /* ---- Score a single voice (higher = better quality) ---- */
   function scoreVoice(voice) {
     const name = (voice.name || '').toLowerCase();
     let s = 1; // baseline so every candidate beats "no voice"
   
     // Strong modern-TTS signals
     if (name.includes('neural'))    s += 50;
     if (name.includes('natural'))   s += 40;
     if (name.includes('premium'))   s += 30;
     if (name.includes('enhanced'))  s += 25;
     if (name.includes('google'))    s += 20;
     if (name.includes('microsoft')) s += 15;
     if (name.includes('siri'))      s += 15;
   
     // Named premium voices (Samantha, Daniel, Karen, etc.)
     for (const p of PREMIUM_NAMES) {
       if (name.includes(p)) { s += 10; break; }
     }
   
     // Prefer local (installed / offline) voices — usually higher quality
     if (voice.localService) s += 5;
   
     return s;
   }
   
   /* ---- Pick the best English voice, US or UK, no regional preference ---- */
   function pickVoice(text) {
     loadVoices(); // refresh — Safari sometimes clears getVoices() after cancel()
     if (!voices.length) return null;
   
     const lp = langPrefix(text);
   
     // For Portuguese, pick the best pt voice.
     if (lp === 'pt') {
       const ptVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
       if (!ptVoices.length) return null;
   
       // Prefer pt-BR if a premium BR voice exists, else any pt voice.
       const brVoices = ptVoices.filter((v) => v.lang.toLowerCase().startsWith('pt-br'));
       const pool = brVoices.length ? brVoices : ptVoices;
   
       return pool.reduce((best, v) => (scoreVoice(v) > scoreVoice(best) ? v : best), pool[0]);
     }
   
     // English: rank every English voice; US and UK are treated equally.
     const enVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
     if (!enVoices.length) return null;
   
     // Narrow to US + UK if we have any — this is the "US or UK" tier.
     const usUk = enVoices.filter((v) => {
       const l = v.lang.toLowerCase();
       return l.startsWith('en-us') || l.startsWith('en-gb');
     });
   
     // Prefer US/UK. Fall back to any English variant only if neither exists.
     const pool = usUk.length ? usUk : enVoices;
   
     let best = pool[0];
     let bestScore = scoreVoice(best);
   
     for (const v of pool) {
       const s = scoreVoice(v);
       // Strict > so the first voice at a given score wins — keeps output stable.
       if (s > bestScore) {
         bestScore = s;
         best = v;
       }
     }
   
     return best;
   }
   
   /* ---- Public API ---- */
   const DEFAULT_RATE = 0.75;
   
   export function speak(text, { rate = DEFAULT_RATE, onStart, onEnd } = {}) {
     if (!synth || !text) {
       onEnd?.();
       return;
     }
   
     // Wait for voices to be ready so the first click doesn't use a fallback.
     waitForVoices().then(() => {
       synth.cancel();
   
       const utter = new SpeechSynthesisUtterance(text);
       utter.rate = rate;
   
       const voice = pickVoice(text);
       if (voice) {
         utter.voice = voice;
         utter.lang = voice.lang;
       } else {
         utter.lang = 'en-US';
       }
   
       utter.onstart = () => onStart?.();
       utter.onend = () => onEnd?.();
       utter.onerror = () => onEnd?.();
   
       synth.speak(utter);
     });
   }
   
   export function cancel() {
     if (synth) synth.cancel();
   }
   
   export function isSupported() {
     return !!synth;
   }
