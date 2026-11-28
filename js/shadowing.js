/* ==========================================================================
   DARWIN — SHADOWING (v4)
   Incremental word-by-word recognition with a live cursor.

   Flow:
   - The student hears the model, then hits "Falar".
   - Recognition runs continuously. Every time the transcript contains the
     next expected word, that word flashes and the cursor advances.
   - Missed words are skipped (uncolored + struck through) — never locked.
   - When the phrase is done, auto-advance after 1.2s.
   - When the whole text is done, show the completion banner.

   Depends on: catalog.json (via fetch), speech.js
   ========================================================================== */

   import { initVoices, speak, cancel, isSupported as speechSupported } from './speech.js';

   const CATALOG_URL = '../content/catalog.json';
   const STORIES_BASE = '../content/';
   const STORAGE_KEY = 'darwin:shadowing:index';
   const LOOKAHEAD = 1;          // allow at most 1 skipped word ahead
   const FLASH_MS = 200;
   
   /* ---- SpeechRecognition wrapper ---- */
   const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
   
   /* ---- DOM refs ---- */
   let scrollEl, stageEl, phraseEl, counterEl, progressBarEl, statusEl;
   let btnListen, btnSpeak, btnClear, btnPrev, btnNext;
   let listenLabel, speakLabel, speedSelect;
   let completionBanner, btnCompletionRestart;
   
   /* ---- Runtime state ---- */
   const state = {
     storyId: null,
     phrases: [],
     index: 0,
     phraseCompleted: [],
     nextWordIndex: 0,
     wordEls: [],
     isPlayingModel: false,
     isListening: false,
     acceptingResults: false,
     recognition: null,
     modelRate: 0.75,
     highlightTimer: null,
     pendingAutoAdvance: null,
     _autoContinue: false,
   };
   
   /* ---- Flash queue ---- */
   const flashQueue = [];
   let flashTimer = null;
   
   /* ==========================================================================
      BOOT
      ========================================================================== */
   export async function initShadowing() {
     scrollEl      = document.getElementById('shadowScrollArea');
     stageEl       = document.getElementById('phraseStage');
     phraseEl      = document.getElementById('phraseText');
     counterEl     = document.getElementById('shadowCounter');
     progressBarEl = document.getElementById('shadowProgressBar');
     statusEl      = document.getElementById('shadowStatus');
     btnListen     = document.getElementById('btnListenPhrase');
     btnSpeak      = document.getElementById('btnSpeak');
     btnClear      = document.getElementById('btnClear');
     btnPrev       = document.getElementById('btnPrev');
     btnNext       = document.getElementById('btnNext');
     listenLabel   = document.getElementById('listenLabel');
     speakLabel    = document.getElementById('speakLabel');
     speedSelect   = document.getElementById('speedSelect');
     completionBanner     = document.getElementById('completionBanner');
     btnCompletionRestart = document.getElementById('btnCompletionRestart');
   
     if (!phraseEl) return;
   
     initVoices();
   
     const storyId = new URLSearchParams(window.location.search).get('id');
     if (!storyId) {
       renderError('Nenhuma história selecionada. Volte à biblioteca para escolher uma.');
       return;
     }
     state.storyId = storyId;
   
     let catalog, rawText;
     try {
       const res = await fetch(CATALOG_URL, { cache: 'no-cache' });
       if (!res.ok) throw new Error(`HTTP ${res.status}`);
       catalog = await res.json();
   
       const story = catalog.find((s) => s.id === storyId);
       if (!story) throw new Error(`História "${storyId}" não encontrada.`);
   
       const res2 = await fetch(`${STORIES_BASE}${story.file}`, { cache: 'no-cache' });
       if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
       rawText = await res2.text();
   
       const parsed = parseStory(rawText);
       applyMetadata(parsed.meta, story);
       state.phrases = splitIntoPhrases(parsed.body);
   
       if (!state.phrases.length) {
         renderError('Este texto não tem frases para praticar.');
         return;
       }
     } catch (err) {
       console.error('[shadowing] load failed', err);
       renderError('Não foi possível carregar o texto. Tente recarregar a página.');
       return;
     }
   
     state.index = clamp(readStoredIndex(storyId), 0, state.phrases.length - 1);
     state.phraseCompleted = state.phrases.map(() => false);
   
     wireControls();
     renderPhrase();
   
     window.addEventListener('beforeunload', cleanup);
   }
   
   /* ==========================================================================
      CONTROLS
      ========================================================================== */
   function wireControls() {
     if (!speechSupported()) {
       btnListen.hidden = true;
       speedSelect.disabled = true;
     }
     if (!SR) {
       btnSpeak.hidden = true;
     }
   
     btnListen.addEventListener('click', onToggleListen);
     btnSpeak.addEventListener('click', onToggleSpeak);
     btnClear.addEventListener('click', onRestartPhrase);
     btnPrev.addEventListener('click', () => goTo(state.index - 1));
     btnNext.addEventListener('click', () => goTo(state.index + 1));
     btnCompletionRestart?.addEventListener('click', onRestartAll);
   
     speedSelect.addEventListener('change', () => {
       const val = parseFloat(speedSelect.value);
       if (!Number.isNaN(val)) {
         state.modelRate = val;
         setStatus(`Velocidade: ${val.toFixed(2)}×`);
       }
     });
   
     document.addEventListener('keydown', (e) => {
       if (e.target.matches('input, textarea, select')) return;
       if (e.key === ' ')      { e.preventDefault(); onToggleListen(); }
       else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); onToggleSpeak(); }
       else if (e.key === 'p' || e.key === 'P' || e.key === 'ArrowLeft')  { e.preventDefault(); goTo(state.index - 1); }
       else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') { e.preventDefault(); goTo(state.index + 1); }
     });
   }
   
   /* ==========================================================================
      MODEL PLAYBACK
      ========================================================================== */
   function onToggleListen() {
     if (!speechSupported()) return;
     if (state.isPlayingModel) { stopModel(); return; }
   
     stopListening();
   
     const text = state.phrases[state.index].text;
     if (!text) return;
   
     state.isPlayingModel = true;
     setStageMode('listening');
     updateListenButton();
     startHighlightSequence();
   
     speak(text, {
       rate: state.modelRate,
       onStart: () => setStatus('Ouvindo o modelo…'),
       onEnd: () => {
         state.isPlayingModel = false;
         setStageMode(null);
         updateListenButton();
         stopHighlightSequence();
         setStatus('');
       },
     });
   }
   
   function stopModel() {
     cancel();
     state.isPlayingModel = false;
     setStageMode(null);
     updateListenButton();
     stopHighlightSequence();
     setStatus('');
   }
   
   function updateListenButton() {
     btnListen.classList.toggle('is-active', state.isPlayingModel);
     btnListen.setAttribute('aria-pressed', String(state.isPlayingModel));
     listenLabel.textContent = state.isPlayingModel ? 'Parar' : 'Ouvir modelo';
   }
   
   /* ==========================================================================
      MIC TOGGLE
      ========================================================================== */
   function onToggleSpeak() {
     if (!SR) return;
   
     if (state.phraseCompleted[state.index]) {
       advanceOrFinish();
       return;
     }
   
     if (state.isListening) {
       stopListening();
       setStatus('Parou. Clique em "Falar" para continuar.', '');
       return;
     }
   
     startListening();
   }
   
   function startListening() {
     stopModel();
     clearCursorForDoneWords();
   
     if (!state.recognition) {
       state.recognition = initRecognition();
       if (!state.recognition) return;
     }
   
     state.nextWordIndex = 0;
     while (
       state.nextWordIndex < state.phrases[state.index].words.length &&
       state.phrases[state.index].words[state.nextWordIndex].done
     ) {
       state.nextWordIndex++;
     }
     markNextWord();
   
     state.acceptingResults = true;
     try { state.recognition.start(); } catch (_) {}
   }
   
   function stopListening() {
     state.acceptingResults = false;
     if (state.recognition && state.isListening) {
       try { state.recognition.stop(); } catch (_) {}
     }
     state.isListening = false;
     setStageMode(null);
     updateSpeakButton();
   }
   
   function updateSpeakButton() {
     const phraseDone = state.phraseCompleted[state.index];
   
     btnSpeak.classList.toggle('is-active', state.isListening);
     btnSpeak.classList.toggle('is-done', phraseDone);
   
     btnSpeak.setAttribute('aria-pressed', String(state.isListening));
     speakLabel.textContent = state.isListening
       ? 'Parar'
       : phraseDone ? 'Próxima' : 'Falar';
   }
   
   /* ==========================================================================
      RECOGNITION
      ========================================================================== */
   function initRecognition() {
     if (!SR) return null;
   
     const r = new SR();
     r.lang = 'en-US';
     r.continuous = true;
     r.interimResults = true;
     r.maxAlternatives = 1;
   
     r.onstart = () => {
       state.isListening = true;
       setStageMode('recording');
       updateSpeakButton();
       setStatus('Ouvindo você… leia a frase em voz alta.');
     };
   
     r.onresult = handleRecognitionResult;
   
     r.onerror = (e) => {
       if (e.error === 'no-speech') {
         setStatus('Não detectei fala. Tente de novo.');
       } else if (e.error === 'aborted') {
         // user stopped — ignore
       } else if (e.error === 'not-allowed') {
         setStatus('Permissão do microfone negada. Habilite o microfone.');
       } else {
         setStatus('Erro no reconhecimento: ' + e.error);
       }
     };
   
     r.onend = () => {
       state.isListening = false;
       state.acceptingResults = false;
       setStageMode(null);
       updateSpeakButton();
       if (!state.phraseCompleted[state.index]) {
         setStatus('Parou. Clique em "Falar" para continuar.');
       }
     };
   
     return r;
   }
   
   /* ==========================================================================
      MATCHING — at most ONE advance per event, try the LATEST spoken token
      first, lookahead limited to LOOKAHEAD skipped words.
      ========================================================================== */
   function handleRecognitionResult(event) {
     if (!state.acceptingResults) return;
   
     const phrase = state.phrases[state.index];
     if (!phrase) return;
     if (state.nextWordIndex >= phrase.words.length) return;
   
     let full = '';
     for (let i = 0; i < event.results.length; i++) {
       full += event.results[i][0].transcript + ' ';
     }
     const tokens = stripPunct(full).split(/\s+/).filter(Boolean);
     if (!tokens.length) return;
   
     const latest = tokens[tokens.length - 1];
   
     // 1) Try to match the latest spoken token against the cursor first,
     //    then look at most LOOKAHEAD words ahead.
     let matchIdx = findMatch(latest, phrase, state.nextWordIndex, LOOKAHEAD);
   
     // 2) Fallback: if the latest didn't match, try older tokens strictly
     //    against the cursor (no lookahead).
     if (matchIdx === -1) {
       const cursorWord = phrase.words[state.nextWordIndex]?.clean;
       if (cursorWord) {
         for (const spoken of tokens) {
           if (wordsMatch(spoken, cursorWord)) {
             matchIdx = state.nextWordIndex;
             break;
           }
         }
       }
     }
   
     if (matchIdx === -1) {
       const expected = phrase.words[state.nextWordIndex];
       if (expected) {
         setStatus(`Ouvi "${latest}" — pode continuar ou tentar "${expected.text}"`);
       }
       return;
     }
   
     // Mark words strictly between cursor and match as skipped
     for (let k = state.nextWordIndex; k < matchIdx; k++) {
       const w = phrase.words[k];
       if (!w.clean) continue;
       w.done = true;
       w.skipped = true;
       const el = state.wordEls[k];
       if (el) {
         el.classList.remove('is-next');
         el.classList.add('is-skipped');
       }
     }
   
     confirmWord(matchIdx);
     state.nextWordIndex = matchIdx + 1;
     markNextWord();
   
     if (state.nextWordIndex >= phrase.words.length) {
       completePhrase();
     } else {
       const next = phrase.words[state.nextWordIndex];
       setStatus(`Agora: "${next.text}"`);
     }
   }
   
   function findMatch(spoken, phrase, start, window) {
     let scanned = 0;
     for (let j = start; j < phrase.words.length && scanned <= window; j++) {
       const target = phrase.words[j];
       if (!target.clean) continue;
       scanned++;
       if (wordsMatch(spoken, target.clean)) return j;
     }
     return -1;
   }
   
   function confirmWord(idx) {
     const phrase = state.phrases[state.index];
     const word = phrase.words[idx];
     if (!word || word.done) return;
   
     word.done = true;
     const el = state.wordEls[idx];
     if (!el) return;
   
     el.classList.remove('is-next');
     enqueueFlash(el);
   }
   
   function enqueueFlash(el) {
     flashQueue.push(el);
     if (!flashTimer) processFlashQueue();
   }
   
   function processFlashQueue() {
     const el = flashQueue.shift();
     if (!el) {
       flashTimer = null;
       return;
     }
     el.classList.add('is-flash');
     flashTimer = setTimeout(() => {
       if (el.isConnected) {
         el.classList.remove('is-flash');
         el.classList.add('is-done');
       }
       processFlashQueue();
     }, FLASH_MS);
   }
   
   function clearFlashQueue() {
     flashQueue.length = 0;
     if (flashTimer) {
       clearTimeout(flashTimer);
       flashTimer = null;
     }
   }
   
   /* ==========================================================================
      PHRASE COMPLETION + AUTO-ADVANCE + COMPLETION BANNER
      ========================================================================== */
   function completePhrase() {
     state.acceptingResults = false;
     state.phraseCompleted[state.index] = true;
     updateProgress();
     updateSpeakButton();
     setStatus('Frase completa!');
     stopListening();
   
     clearTimeout(state.pendingAutoAdvance);
     state.pendingAutoAdvance = setTimeout(() => {
       if (state.index < state.phrases.length - 1) {
         goTo(state.index + 1);
         if (state.recognition && !state.isListening && state._autoContinue) {
           startListening();
         }
       } else {
         showCompletionBanner();
       }
     }, 1200);
   }
   
   function advanceOrFinish() {
     if (state.index < state.phrases.length - 1) {
       goTo(state.index + 1);
     } else {
       clearTimeout(state.pendingAutoAdvance);
       showCompletionBanner();
     }
   }
   
   function showCompletionBanner() {
     stopListening();
     stopModel();
     clearFlashQueue();
     clearTimeout(state.pendingAutoAdvance);
   
     stageEl.hidden = true;
     btnPrev.disabled = true;
     btnNext.disabled = true;
     btnListen.hidden = true;
     btnSpeak.hidden = true;
     btnClear.hidden = true;
     speedSelect.disabled = true;
     document.querySelector('.shadow-controls')?.setAttribute('hidden', '');
     document.querySelector('.shadow-nav')?.setAttribute('hidden', '');
   
     if (completionBanner) {
       completionBanner.hidden = false;
       completionBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
     }
   
     setStatus('');
   }
   
   function onRestartAll() {
     state.phrases.forEach((phrase) => {
       phrase.words.forEach((w) => { w.done = false; w.skipped = false; });
     });
     state.phraseCompleted = state.phrases.map(() => false);
     state.index = 0;
     state.nextWordIndex = 0;
     storeIndex(state.storyId, 0);
   
     if (completionBanner) completionBanner.hidden = true;
     stageEl.hidden = false;
     btnListen.hidden = !speechSupported();
     btnSpeak.hidden = !SR;
     btnClear.hidden = false;
     speedSelect.disabled = false;
     document.querySelector('.shadow-controls')?.removeAttribute('hidden');
     document.querySelector('.shadow-nav')?.removeAttribute('hidden');
   
     renderPhrase();
   }
   
   /* ==========================================================================
      WORD CLICKS
      ========================================================================== */
   function renderTokens(container, text) {
     container.innerHTML = '';
     const tokens = text.split(/(\s+)/);
     const wordEls = [];
   
     tokens.forEach((token) => {
       if (/^\s+$/.test(token)) {
         container.appendChild(document.createTextNode(token));
         return;
       }
       const match = token.match(/^([^\w’'-]*)([\w’'-]+)([^\w’'-]*)$/);
       if (!match) {
         container.appendChild(document.createTextNode(token));
         return;
       }
       const [, leading, core, trailing] = match;
       if (leading) container.appendChild(document.createTextNode(leading));
   
       const span = document.createElement('span');
       span.className = 'word-token';
       span.textContent = core;
       span.setAttribute('role', 'button');
       span.setAttribute('tabindex', '0');
       span.dataset.word = core;
   
       const pronounce = (e) => {
         e.stopPropagation();
         if (!speechSupported()) return;
         cancel();
         state.isPlayingModel = false;
         updateListenButton();
         stopHighlightSequence();
         setActiveWord(span);
         speak(core, {
           rate: state.modelRate,
           onEnd: () => setActiveWord(null),
         });
       };
   
       span.addEventListener('click', pronounce);
       span.addEventListener('keydown', (e) => {
         if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pronounce(e); }
       });
   
       container.appendChild(span);
       wordEls.push(span);
       if (trailing) container.appendChild(document.createTextNode(trailing));
     });
   
     return wordEls;
   }
   
   /* ==========================================================================
      HIGHLIGHT SEQUENCE
      ========================================================================== */
   function setActiveWord(el) {
     phraseEl.querySelectorAll('.word-token.is-active').forEach((w) => w.classList.remove('is-active'));
     if (el) el.classList.add('is-active');
   }
   
   function startHighlightSequence() {
     stopHighlightSequence();
     if (!state.wordEls.length) return;
     const perWordMs = Math.max(120, 420 / Math.max(0.3, state.modelRate));
     let i = 0;
     setActiveWord(state.wordEls[0]);
     state.highlightTimer = setInterval(() => {
       i++;
       if (i >= state.wordEls.length) { stopHighlightSequence(); return; }
       setActiveWord(state.wordEls[i]);
     }, perWordMs);
   }
   
   function stopHighlightSequence() {
     if (state.highlightTimer) {
       clearInterval(state.highlightTimer);
       state.highlightTimer = null;
     }
     setActiveWord(null);
   }
   
   function clearCursorForDoneWords() {
     state.wordEls.forEach((el, i) => {
       if (state.phrases[state.index].words[i].done) el.classList.remove('is-next');
     });
   }
   
   function markNextWord() {
     state.wordEls.forEach((el) => el.classList.remove('is-next'));
     if (state.nextWordIndex < state.wordEls.length) {
       state.wordEls[state.nextWordIndex].classList.add('is-next');
     }
   }
   
   /* ==========================================================================
      NAVIGATION
      ========================================================================== */
   function goTo(newIndex) {
     if (newIndex < 0 || newIndex >= state.phrases.length) return;
     if (newIndex === state.index) return;
   
     const wasListening = state.isListening;
     state._autoContinue = wasListening;
   
     stopModel();
     stopListening();
     clearFlashQueue();
     clearTimeout(state.pendingAutoAdvance);
   
     state.index = newIndex;
     storeIndex(state.storyId, state.index);
     renderPhrase();
   }
   
   /* ==========================================================================
      RENDERING
      ========================================================================== */
   function renderPhrase() {
     const phrase = state.phrases[state.index];
     if (!phrase) return;
   
     clearFlashQueue();
   
     state.nextWordIndex = 0;
     while (
       state.nextWordIndex < phrase.words.length &&
       phrase.words[state.nextWordIndex].done
     ) {
       state.nextWordIndex++;
     }
   
     state.wordEls = renderTokens(phraseEl, phrase.text);
   
     phrase.words.forEach((w, i) => {
       if (w.done && !w.skipped && state.wordEls[i]) {
         state.wordEls[i].classList.add('is-done');
       } else if (w.skipped && state.wordEls[i]) {
         state.wordEls[i].classList.add('is-skipped');
       }
     });
   
     markNextWord();
     updateProgress();
     updateSpeakButton();
     updateListenButton();
   
     btnPrev.disabled = state.index === 0;
     btnNext.disabled = state.index === state.phrases.length - 1;
   
     counterEl.textContent = `${state.index + 1} / ${state.phrases.length}`;
     setStatus('');
     scrollEl.scrollTop = 0;
   }
   
   function updateProgress() {
     const total = state.phrases.length;
     const done = state.phraseCompleted.filter(Boolean).length;
     const pct = total > 0 ? Math.round((done / total) * 100) : 0;
     progressBarEl.style.width = `${pct}%`;
   }
   
   function setStageMode(mode) {
     stageEl.classList.remove('is-listening', 'is-recording');
     if (mode === 'listening') stageEl.classList.add('is-listening');
     if (mode === 'recording') stageEl.classList.add('is-recording');
   }
   
   function setStatus(msg, tone) {
     statusEl.textContent = msg || '';
     statusEl.classList.remove('is-error', 'is-success');
     if (tone === 'error')   statusEl.classList.add('is-error');
     if (tone === 'success') statusEl.classList.add('is-success');
   }
   
   /* ==========================================================================
      RESTART PHRASE
      ========================================================================== */
   function onRestartPhrase() {
     stopListening();
     clearFlashQueue();
     const phrase = state.phrases[state.index];
     phrase.words.forEach((w) => { w.done = false; w.skipped = false; });
     state.phraseCompleted[state.index] = false;
     state.nextWordIndex = 0;
     state.wordEls.forEach((el) => {
       el.classList.remove('is-done', 'is-flash', 'is-next', 'is-skipped');
     });
     markNextWord();
     updateProgress();
     updateSpeakButton();
     setStatus('Frase reiniciada.');
   }
   
   /* ==========================================================================
      MATCHING HELPERS
      ========================================================================== */
   function stripPunct(s) {
     return String(s).toLowerCase().replace(/[^a-z0-9\s']/g, ' ').replace(/\s+/g, ' ').trim();
   }
   
   function wordsMatch(spoken, target) {
     if (!spoken || !target) return false;
     if (spoken === target) return true;
   
     // Short words must match exactly — "the" must not match "that"
     if (target.length < 4 || spoken.length < 4) return false;
   
     if (spoken.startsWith(target)) return true;
     if (target.startsWith(spoken) && spoken.length >= Math.ceil(target.length * 0.75)) return true;
   
     if (target.length >= 5 && spoken.length >= 5 && editDistance(spoken, target) <= 1) return true;
   
     return false;
   }
   
   function editDistance(a, b) {
     const m = a.length, n = b.length;
     if (!m) return n;
     if (!n) return m;
     let prev = new Array(n + 1);
     let curr = new Array(n + 1);
     for (let j = 0; j <= n; j++) prev[j] = j;
     for (let i = 1; i <= m; i++) {
       curr[0] = i;
       for (let j = 1; j <= n; j++) {
         curr[j] = a[i - 1] === b[j - 1]
           ? prev[j - 1]
           : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]);
       }
       [prev, curr] = [curr, prev];
     }
     return prev[n];
   }
   
   /* ==========================================================================
      CLEANUP
      ========================================================================== */
   function cleanup() {
     cancel();
     stopListening();
     stopHighlightSequence();
     clearFlashQueue();
     clearTimeout(state.pendingAutoAdvance);
   }
   
   /* ==========================================================================
      STORAGE
      ========================================================================== */
   function readStoredIndex(storyId) {
     try {
       const raw = localStorage.getItem(STORAGE_KEY);
       const map = raw ? JSON.parse(raw) : {};
       return Number(map[storyId]) || 0;
     } catch (_) { return 0; }
   }
   function storeIndex(storyId, index) {
     try {
       const raw = localStorage.getItem(STORAGE_KEY);
       const map = raw ? JSON.parse(raw) : {};
       map[storyId] = index;
       localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
     } catch (_) {}
   }
   function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
   
   /* ==========================================================================
      STORY PARSING
      ========================================================================== */
   function parseStory(raw) {
     const meta = {};
     let body = '';
     const lines = raw.split(/\r?\n/);
     let section = 'headers';
     for (const line of lines) {
       const trimmed = line.trim();
       if (trimmed === '--- BODY ---')    { section = 'body';    continue; }
       if (trimmed === '--- LEXICON ---') { section = 'lexicon'; continue; }
       if (section === 'headers') {
         const m = trimmed.match(/^#\s*([A-Z_]+)\s*:\s*(.*)$/);
         if (m) meta[m[1]] = m[2].trim();
       } else if (section === 'body') {
         body += line + '\n';
       }
     }
     const paragraphs = body
       .split(/\n\s*\n/)
       .map((p) => p.replace(/\s+/g, ' ').trim())
       .filter(Boolean);
     return { meta, body: paragraphs };
   }
   
   /* ==========================================================================
      SENTENCE SPLITTING
      words[] contains ONLY core words (no punctuation entries) so that
      phrase.words[i] and state.wordEls[i] always refer to the same word.
      ========================================================================== */
   function splitIntoPhrases(paragraphs) {
     const lines = [];
     for (const p of paragraphs) {
       const text = p.replace(/\s+/g, ' ').trim();
       if (!text) continue;
       const rough = text.match(/[^.!?;]+[.!?;]+["')\]]?|[^.!?;]+$/g) || [text];
       for (const s of rough) {
         const sentence = s.trim();
         if (!sentence) continue;
         if (sentence.length > 160) {
           const chunks = sentence.match(/[^,:]+[,:]?/g) || [sentence];
           for (const c of chunks) {
             const clean = c.trim();
             if (clean) lines.push(clean);
           }
         } else {
           lines.push(sentence);
         }
       }
     }
   
     return lines.map((line) => {
       const tokens = line.split(/(\s+)/);
       const words = [];
       tokens.forEach((t) => {
         if (/^\s+$/.test(t) || !t) return;
         const match = t.match(/^([^\w’'-]*)([\w’'-]+)([^\w’'-]*)$/);
         if (!match) return;
         const [, , core] = match;
         if (!core) return;
         words.push({ text: core, clean: stripPunct(core), done: false, skipped: false });
       });
       return { text: line, words };
     });
   }
   
   /* ==========================================================================
      METADATA + ERROR
      ========================================================================== */
   function applyMetadata(meta, story) {
     document.title = `${meta.TITLE_EN || story.title_en} — Shadowing`;
   
     const metaLineEl = document.querySelector('.chapter-meta');
     if (!metaLineEl) return;
   
     const subject = (meta.SUBJECT || story.subject || '').toUpperCase();
     const level   = (meta.CEFR || story.level || '').toUpperCase();
     const minutes = meta.READ_MINUTES || story.read_minutes || '';
   
     metaLineEl.innerHTML = `
       <span class="chapter-meta__subject">${escapeMeta(subject)}</span>
       <span class="chapter-meta__dot">·</span>
       <span class="cefr-badge" data-level="${escapeMeta(level.toLowerCase())}">${escapeMeta(level)}</span>
       <span class="chapter-meta__level-label">${escapeMeta(labelFor(level))}</span>
       <span class="chapter-meta__rule" aria-hidden="true"></span>
       <span class="chapter-meta__read-time">${escapeMeta(minutes)} min de leitura</span>
     `;
   
     const titleEl = document.querySelector('.chapter-title');
     if (titleEl && meta.TITLE_EN) titleEl.textContent = meta.TITLE_EN;
   }
   
   function labelFor(code) {
     const map = {
       A1: 'Iniciante', A2: 'Básico', B1: 'Intermediário',
       B2: 'Intermediário Alto', C1: 'Avançado', C2: 'Proficiente',
     };
     return map[code] || code;
   }
   
   function escapeMeta(str) {
     return String(str)
       .replace(/&/g, '&amp;').replace(/</g, '&lt;')
       .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
   }
   
   function renderError(message) {
     phraseEl.textContent = message;
     btnListen.disabled = true;
     btnSpeak.disabled = true;
     btnPrev.disabled = true;
     btnNext.disabled = true;
     speedSelect.disabled = true;
   }
