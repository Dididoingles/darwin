/* ==========================================================================
   DARWIN — POPOVER
   Owns the word popover DOM: positioning, drawer, three action buttons.
   Knows nothing about the catalog, the .txt, or the reader's layout.
   Depends on: speech.js, utils.js
   ========================================================================== */

   import { escapeHtml } from './utils.js';
   import { speak, cancel as cancelSpeech, isSupported } from './speech.js';
   
   export class Popover {
     constructor({ scrollContainer, onClose } = {}) {
       this.scrollContainer = scrollContainer;
       this.onClose = onClose;
   
       /* ---- DOM refs ---- */
       this.el             = document.getElementById('wordPopover');
       this.arrowEl        = document.getElementById('popoverArrow');
       this.titleEl        = document.getElementById('popoverWordTitle');
       this.phoneticEl     = document.getElementById('popoverPhonetic');
       this.closeBtn       = document.getElementById('closePopoverBtn');
       this.btnPronounce   = document.getElementById('btnPronounce');
       this.btnMeaning     = document.getElementById('btnMeaning');
       this.btnTranslate   = document.getElementById('btnTranslate');
       this.speakingEl     = document.getElementById('speakingIndicator');
       this.chevronMeaning = document.getElementById('chevronMeaning');
       this.chevronTranslate = document.getElementById('chevronTranslate');
       this.resultPanel    = document.getElementById('popoverResultPanel');
       this.resultLabel    = document.getElementById('resultLabel');
       this.resultBody     = document.getElementById('resultBody');
   
       /* ---- State ---- */
       this.activeWordEl  = null;
       this.activeWord    = '';
       this.activeEntry   = null;
       this.activeMode    = null; // 'meaning' | 'translate' | null
   
       this._wireEvents();
     }
   
     /* ==========================================================================
        PUBLIC API
        ========================================================================== */
     open(wordEl, word, entry) {
       // Toggle off if the same word is clicked again
       if (this.activeWordEl === wordEl && this.el.classList.contains('is-visible')) {
         this.close();
         return;
       }
   
       this.activeWordEl?.classList.remove('is-active');
   
       this.activeWordEl = wordEl;
       this.activeWord = word;
       this.activeEntry = entry || null;
       this.activeMode = null;
   
       this.activeWordEl.classList.add('is-active');
   
       this.titleEl.textContent = word;
       this.phoneticEl.textContent = entry?.phonetic || '';
   
       this._resetDrawer();
       this.el.classList.remove('is-hidden');
       this.el.classList.add('is-visible');
       this._position();
     }
   
     close() {
       this.el.classList.remove('is-visible');
       this.el.classList.add('is-hidden');
       this.el.style.opacity = '';
       this.el.style.pointerEvents = '';
   
       this.activeWordEl?.classList.remove('is-active');
       this.activeWordEl = null;
       this.activeEntry = null;
       this.activeMode = null;
   
       cancelSpeech();
       this.speakingEl?.classList.remove('is-visible');
   
       this.onClose?.();
     }
   
     reposition() {
       if (this.activeWordEl && this.el.classList.contains('is-visible')) {
         this._position();
       }
     }
   
     isOpen() {
       return this.el.classList.contains('is-visible');
     }
   
     /* ==========================================================================
        POSITIONING
        ========================================================================== */
     _position() {
       const targetEl = this.activeWordEl;
       if (!targetEl) return;
   
       const rect = targetEl.getBoundingClientRect();
       const bounds = this.scrollContainer?.getBoundingClientRect() || { top: 0, bottom: window.innerHeight };
   
       // Hide gracefully if the word scrolled out of the visible region
       if (rect.bottom < bounds.top || rect.top > bounds.bottom) {
         this.el.style.opacity = '0';
         this.el.style.pointerEvents = 'none';
         return;
       }
       this.el.style.opacity = '';
       this.el.style.pointerEvents = '';
   
       const popWidth  = this.el.offsetWidth;
       const popHeight = this.el.offsetHeight;
       const margin = 12;
       const gap = 10;
   
       const wordCenterX = rect.left + rect.width / 2;
       let left = wordCenterX - popWidth / 2;
       const maxLeft = window.innerWidth - popWidth - margin;
       left = Math.max(margin, Math.min(left, maxLeft));
   
       let top = rect.bottom + gap;
       let placedAbove = false;
   
       if (top + popHeight > window.innerHeight - margin && rect.top - popHeight - gap > margin) {
         top = rect.top - popHeight - gap;
         placedAbove = true;
       }
   
       this.el.style.left = `${Math.round(left)}px`;
       this.el.style.top = `${Math.round(top)}px`;
   
       const arrowOffset = Math.max(18, Math.min(wordCenterX - left - 7, popWidth - 26));
       this.arrowEl.style.left = `${Math.round(arrowOffset)}px`;
   
       if (placedAbove) {
         this.arrowEl.style.top = 'auto';
         this.arrowEl.style.bottom = '-7px';
         this.arrowEl.classList.add('arrow-bottom');
       } else {
         this.arrowEl.style.bottom = 'auto';
         this.arrowEl.style.top = '-7px';
         this.arrowEl.classList.remove('arrow-bottom');
       }
     }
   
     /* ==========================================================================
        DRAWER
        ========================================================================== */
     _resetDrawer() {
       this.resultPanel.classList.remove('is-open');
       this.resultLabel.textContent = '';
       this.resultBody.innerHTML = '';
       this.chevronMeaning.classList.remove('rotate-180');
       this.chevronTranslate.classList.remove('rotate-180');
     }
   
     _openDrawer(label, htmlContent) {
       this.resultLabel.textContent = label;
       this.resultBody.innerHTML = htmlContent;
       this.resultPanel.classList.add('is-open');
       this._position();
     }
   
     /* ==========================================================================
        EVENT WIRING
        ========================================================================== */
     _wireEvents() {
       this.closeBtn.addEventListener('click', (e) => {
         e.stopPropagation();
         this.close();
       });
   
       // Prevent clicks inside the popover from bubbling to the document
       this.el.addEventListener('click', (e) => e.stopPropagation());
   
       document.addEventListener('click', () => {
         if (this.isOpen()) this.close();
       });
   
       document.addEventListener('keydown', (e) => {
         if (e.key === 'Escape' && this.isOpen()) this.close();
       });
   
       window.addEventListener('resize', () => this.reposition());
   
       /* ---- Button 1: Ouvir pronúncia ---- */
       this.btnPronounce.addEventListener('click', () => {
         if (!this.activeWord) return;
   
         if (!isSupported()) {
           this._openDrawer(
             'Pronúncia',
             '<p class="result-missing">Seu navegador não suporta síntese de voz.</p>'
           );
           return;
         }
   
         speak(this.activeWord, {
           rate: 0.75,
           onStart: () => this.speakingEl?.classList.add('is-visible'),
           onEnd:   () => this.speakingEl?.classList.remove('is-visible'),
         });
       });
   
       /* ---- Button 2: Significado (em Inglês) ---- */
       this.btnMeaning.addEventListener('click', () => {
         if (!this.activeWord) return;
   
         if (this.activeMode === 'meaning') {
           this.activeMode = null;
           this._resetDrawer();
           this._position();
           return;
         }
   
         this.activeMode = 'meaning';
         this._resetDrawer();
         this.chevronMeaning.classList.add('rotate-180');
   
         const entry = this.activeEntry;
         if (entry) {
           this._openDrawer(
             `Significado (em Inglês) • ${entry.pos || ''}`.trim(),
             `<p>${escapeHtml(entry.en)}</p>`
           );
         } else {
           this._openDrawer(
             'Significado (em Inglês)',
             `<p class="result-missing">Definição não encontrada para "${escapeHtml(this.activeWord)}".</p>`
           );
         }
       });
   
       /* ---- Button 3: Tradução ---- */
       this.btnTranslate.addEventListener('click', () => {
         if (!this.activeWord) return;
   
         if (this.activeMode === 'translate') {
           this.activeMode = null;
           this._resetDrawer();
           this._position();
           return;
         }
   
         this.activeMode = 'translate';
         this._resetDrawer();
         this.chevronTranslate.classList.add('rotate-180');
   
         const entry = this.activeEntry;
         if (entry) {
           this._openDrawer(
             'Tradução (Português)',
             `<p class="result-translation">${escapeHtml(entry.pt)}</p>`
           );
         } else {
           this._openDrawer(
             'Tradução (Português)',
             `<p class="result-missing">Tradução não disponível para "${escapeHtml(this.activeWord)}".</p>`
           );
         }
       });
     }
   }
