/* ==========================================================================
   DARWIN — SPEECH
   Voice picker + speak/cancel. No DOM, no UI.
   Based on the heuristic from the project guide.
   ========================================================================== */

   const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

   let voices = [];
   
   /* ---- Voice loading (Safari/Chrome are async about this) ---- */
   export function initVoices() {
     if (!synth) return;
     loadVoices();
     if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices);
     setTimeout(loadVoices, 250);
     setTimeout(loadVoices, 1000);
     setTimeout(loadVoices, 2500);
   }
   
   function loadVoices() {
     if (!synth) return;
     voices = synth.getVoices() || [];
   }
   
   /* ---- Language heuristic (from the guide) ---- */
   function langPrefix(text) {
     const t = (text || '').toLowerCase();
     const pt = (t.match(/\b(o|a|os|as|um|uma|de|do|da|que|e|é|para|com|não|em|isso|me|eu|você|está)\b/g) || []).length;
     const en = (t.match(/\b(the|a|an|is|are|was|were|to|of|and|in|for|with|not|this|that|i|you|it|my)\b/g) || []).length;
     return pt > en ? 'pt' : 'en';
   }
   
   /* ---- Voice picker (from the guide) ---- */
   function pickVoice(text) {
     if (!voices.length) loadVoices();
     if (!voices.length) return null;
   
     const lp = langPrefix(text);
     let best = null;
     let bestScore = -1;
   
     for (const v of voices) {
       if (!v.lang || !v.lang.toLowerCase().startsWith(lp)) continue;
       const name = (v.name || '').toLowerCase();
       let s = 1;
       if (name.includes('neural'))    s += 50;
       if (name.includes('natural'))   s += 40;
       if (name.includes('premium'))   s += 30;
       if (name.includes('enhanced'))  s += 25;
       if (name.includes('google'))    s += 20;
       if (name.includes('microsoft')) s += 15;
       if (name.includes('siri'))      s += 15;
       if (v.localService)             s += 5;
       if (s > bestScore) { bestScore = s; best = v; }
     }
   
     return best || voices.find((v) => v.default) || voices[0] || null;
   }
   
   /* ---- Public API ---- */
   const DEFAULT_RATE = 0.75;
   
   export function speak(text, { rate = DEFAULT_RATE, onStart, onEnd } = {}) {
     if (!synth || !text) {
       onEnd?.();
       return;
     }
   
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
   }
   
   export function cancel() {
     if (synth) synth.cancel();
   }
   
   export function isSupported() {
     return !!synth;
   }
