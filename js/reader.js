/* ==========================================================================
   DARWIN — READER
   Orchestrator for reader.html.
   - Reads ?id= from URL
   - Fetches the matching .txt from the catalog
   - Parses headers / body / lexicon
   - Tokenizes body into clickable word spans
   - Wires popover + progress bar + "Ouvir texto" button
   Depends on: catalog data (via fetch), popover.js, speech.js, utils.js
   ========================================================================== */

   import { normalizeText } from './utils.js';
   import { Popover } from './popover.js';
   import { initVoices, speak, cancel, isSupported } from './speech.js';
   
   const CATALOG_URL = '../content/catalog.json';
   const STORIES_BASE = '../content/';
   
   /* ==========================================================================
      BOOT
      ========================================================================== */
   export async function initReader() {
     const scrollEl = document.getElementById('readerScrollArea');
     const passageEl = document.getElementById('readingPassage');
     if (!scrollEl || !passageEl) return; // not on the reader page
   
     // Show loading message while we fetch the catalog and story
     showLoading(passageEl);
   
     initVoices();
   
     const storyId = new URLSearchParams(window.location.search).get('id');
     if (!storyId) {
       renderError(passageEl, 'Nenhuma história selecionada. Volte à biblioteca para escolher uma.');
       return;
     }
   
     let catalog;
     try {
       const res = await fetch(CATALOG_URL, { cache: 'no-cache' });
       if (!res.ok) throw new Error(`HTTP ${res.status}`);
       catalog = await res.json();
     } catch (err) {
       console.error('[reader] catalog fetch failed', err);
       renderError(passageEl, 'Não foi possível carregar o catálogo. Tente recarregar a página.');
       return;
     }
   
     const story = catalog.find((s) => s.id === storyId);
     if (!story) {
       renderError(passageEl, `História "${storyId}" não encontrada.`);
       return;
     }
   
     let rawText;
     try {
       const res = await fetch(`${STORIES_BASE}${story.file}`, { cache: 'no-cache' });
       if (!res.ok) throw new Error(`HTTP ${res.status}`);
       rawText = await res.text();
     } catch (err) {
       console.error('[reader] story fetch failed', err);
       renderError(passageEl, 'Não foi possível carregar o texto. Tente recarregar a página.');
       return;
     }
   
     const parsed = parseStory(rawText);
     applyMetadata(parsed.meta, story);
     renderPassage(passageEl, parsed.body);
     setupListenTextButton(parsed.body); // ← FIX: pass the actual paragraphs array
     setupShadowingCta(storyId);   
   
     /* ---- Popover ---- */
     const popover = new Popover({ scrollContainer: scrollEl });
   
     /* ---- Token wiring ---- */
     passageEl.querySelectorAll('.word-token').forEach((span) => {
       const word = span.dataset.word;
       const entry = lookupEntry(parsed.lexicon, word);
   
       span.addEventListener('click', (e) => {
         e.stopPropagation();
         popover.open(span, word, entry);
       });
   
       span.addEventListener('keydown', (e) => {
         if (e.key === 'Enter' || e.key === ' ') {
           e.preventDefault();
           e.stopPropagation();
           popover.open(span, word, entry);
         }
       });
     });
   
     /* ---- Progress bar + repositioning on scroll ---- */
     const progressTextEl = document.getElementById('readProgressText');
     const progressBarEl  = document.getElementById('readProgressBar');
   
     const updateProgress = () => {
       const { scrollTop, scrollHeight, clientHeight } = scrollEl;
       const maxScroll = scrollHeight - clientHeight;
       const pct = maxScroll > 0
         ? Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100)))
         : 100;
       if (progressTextEl) progressTextEl.textContent = `${pct}%`;
       if (progressBarEl)  progressBarEl.style.width = `${pct}%`;
     };
   
     scrollEl.addEventListener('scroll', () => {
       updateProgress();
       popover.reposition();
     }, { passive: true });
   
     updateProgress();
   }
   
   /* ==========================================================================
      PARSING
      Loose format:
        # KEY: value
        --- BODY ---
        paragraph 1
        paragraph 2
        --- LEXICON ---
        word | phonetic | pos | english | portuguese
      ========================================================================== */
   function parseStory(raw) {
     const meta = {};
     let body = '';
     let lexiconRaw = '';
   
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
       } else if (section === 'lexicon') {
         lexiconRaw += line + '\n';
       }
     }
   
     const paragraphs = body
       .split(/\n\s*\n/)
       .map((p) => p.replace(/\s+/g, ' ').trim())
       .filter(Boolean);
   
     const lexicon = parseLexicon(lexiconRaw);
   
     return { meta, body: paragraphs, lexicon };
   }
   
   function parseLexicon(raw) {
     const lexicon = {};
   
     raw.split(/\r?\n/).forEach((line) => {
       const trimmed = line.trim();
       if (!trimmed) return;
   
       const parts = trimmed.split('|').map((s) => s.trim());
       if (parts.length < 5) {
         console.warn('[reader] skipping malformed lexicon line:', trimmed);
         return;
       }
   
       const [word, phonetic, pos, en, pt] = parts;
       lexicon[normalizeKey(word)] = { phonetic, pos, en, pt };
     });
   
     return lexicon;
   }
   
   /* Normalize a word for lookup: lowercase, trim, keep internal hyphen/apostrophe. */
   function normalizeKey(word) {
     return String(word).toLowerCase().replace(/^[^a-z’'-]+|[^a-z’'-]+$/g, '');
   }
   
   function lookupEntry(lexicon, word) {
     return lexicon[normalizeKey(word)] || null;
   }
   
   /* ==========================================================================
      METADATA → HEADER
      Uses Option A: single meta line replaces the old kicker.
      ========================================================================== */
   function applyMetadata(meta, story) {
     document.title = `${meta.TITLE_EN || story.title_en} — Darwin`;
   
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
       A1: 'Iniciante',
       A2: 'Básico',
       B1: 'Intermediário',
       B2: 'Intermediário Alto',
       C1: 'Avançado',
       C2: 'Proficiente',
     };
     return map[code] || code;
   }
   
   function escapeMeta(str) {
     return String(str)
       .replace(/&/g, '&amp;')
       .replace(/</g, '&lt;')
       .replace(/>/g, '&gt;')
       .replace(/"/g, '&quot;');
   }
   
   /* ==========================================================================
      TOKENIZATION
      ========================================================================== */
   function renderPassage(passageEl, paragraphs) {
     passageEl.innerHTML = '';
   
     paragraphs.forEach((paragraphText) => {
       const p = document.createElement('p');
       const tokens = paragraphText.split(/(\s+)/);
   
       tokens.forEach((token) => {
         if (/^\s+$/.test(token)) {
           p.appendChild(document.createTextNode(token));
           return;
         }
   
         const match = token.match(/^([^\w’'-]*)([\w’'-]+)([^\w’'-]*)$/);
         if (!match) {
           p.appendChild(document.createTextNode(token));
           return;
         }
   
         const [, leadingPunct, coreWord, trailingPunct] = match;
         if (leadingPunct) p.appendChild(document.createTextNode(leadingPunct));
   
         const span = document.createElement('span');
         span.className = 'word-token';
         span.textContent = coreWord;
         span.setAttribute('role', 'button');
         span.setAttribute('tabindex', '0');
         span.dataset.word = coreWord;
   
         p.appendChild(span);
         if (trailingPunct) p.appendChild(document.createTextNode(trailingPunct));
       });
   
       passageEl.appendChild(p);
     });
   }
   
   /* ==========================================================================
      LOADING & ERROR STATES
      ========================================================================== */
   function showLoading(passageEl) {
     passageEl.innerHTML = `
       <p style="color: var(--driftwood); font-size: 0.95rem; font-style: italic;">
         Carregando história...
       </p>
     `;
   }
   
   function renderError(passageEl, message) {
     passageEl.innerHTML = `
       <p style="color: var(--driftwood); font-size: 0.95rem;">
         ${message}
       </p>
     `;
   }
   
   /* ==========================================================================
      LISTEN TO FULL TEXT
      Reads the entire passage aloud using the shared speech wrapper.
      ========================================================================== */
   function setupListenTextButton(paragraphs) {
     const btn = document.getElementById('btnListenText');
     if (!btn) return;
   
     // Hide the button if speech synthesis isn't available.
     if (!isSupported()) {
       btn.hidden = true;
       return;
     }
   
     // Build the plain text from the paragraphs (strip extra whitespace).
     const fullText = paragraphs
       .map((p) => p.replace(/\s+/g, ' ').trim())
       .filter(Boolean)
       .join(' ');
   
     if (!fullText) {
       btn.hidden = true;
       return;
     }
   
     let speaking = false;
   
     const setSpeaking = (on) => {
       speaking = on;
       btn.classList.toggle('is-speaking', on);
       btn.setAttribute('aria-pressed', String(on));
       const label = btn.querySelector('.listen-text-label');
       if (label) label.textContent = on ? 'Parar leitura' : 'Ouvir texto';
     };
   
     const stop = () => {
       if (!speaking) return;
       cancel();
       setSpeaking(false);
     };
   
     btn.addEventListener('click', () => {
       if (speaking) {
         stop();
         return;
       }
   
       setSpeaking(true);
       speak(fullText, {
         onEnd: () => setSpeaking(false),
       });
     });
   
     // Stop reading if the user navigates away.
     window.addEventListener('beforeunload', stop, { once: true });
   
     // Stop reading when a single word is spoken via the popover (avoid overlap).
     document.addEventListener('darwin:word-spoken', stop);
   }

   /* ==========================================================================
   SHADOWING CTA
   Reveals the end-of-text button and points it at the shadowing page.
   ========================================================================== */
function setupShadowingCta(storyId) {
    const link = document.getElementById('btnShadowing');
    if (!link) return;
    link.href = `../shadowing/index.html?id=${encodeURIComponent(storyId)}`;
    link.hidden = false;
  }
