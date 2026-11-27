/* ==========================================================================
   DARWIN — CATALOG
   Fetches content/catalog.json and renders story cards.
   Owns search behavior on the selection page.
   ========================================================================== */

   import { escapeHtml, normalizeText, cefrLabel, cefrAttr } from './utils.js';

   const CATALOG_URL = 'content/catalog.json';
   const READER_URL = 'reader/';
   
   /* ---- DOM refs (resolved lazily so this file can be loaded before DOM if needed) ---- */
   let cardsGridEl, storyCountEl, searchFieldEl, searchInputEl,
       searchClearBtn, filterResultCountEl, emptyStateEl;
   
   /* ---- State ---- */
   let stories = [];
   let searchTerm = '';
   
   /* ==========================================================================
      BOOT
      ========================================================================== */
   export async function initCatalog() {
     resolveDom();
     if (!cardsGridEl) return; // not on the selection page
   
     try {
       const res = await fetch(CATALOG_URL, { cache: 'no-cache' });
       if (!res.ok) throw new Error(`HTTP ${res.status}`);
       stories = await res.json();
     } catch (err) {
       console.error('[catalog] failed to load', err);
       renderLoadError();
       return;
     }
   
     renderCards();
     wireFilters();
     applyFilters();
   }
   
   function resolveDom() {
     cardsGridEl         = document.getElementById('cardsGrid');
     storyCountEl        = document.getElementById('storyCount');
     searchFieldEl       = document.getElementById('searchField');
     searchInputEl       = document.getElementById('searchInput');
     searchClearBtn      = document.getElementById('searchClearBtn');
     filterResultCountEl = document.getElementById('filterResultCount');
     emptyStateEl        = document.getElementById('emptyState');
   }
   
   /* ==========================================================================
      CARD RENDERING
      ========================================================================== */
   function createCard(story) {
     const card = document.createElement('a');
     card.className = 'story-card';
     card.href = `${READER_URL}?id=${encodeURIComponent(story.id)}`;
     card.setAttribute('aria-label', `Ler: ${story.title_en}`);
     
     // Data attributes for search
     card.dataset.levelNorm = normalizeText(story.level);    // "b1"
     card.dataset.labelNorm = normalizeText(cefrLabel(story.level)); // "intermediario"
     card.dataset.titleNorm = normalizeText(story.title_en);
   
     /* ---- Image wrapper with skeleton loader ---- */
     const imgWrapper = document.createElement('div');
     imgWrapper.className = 'card-image-wrapper';
   
     const img = document.createElement('img');
     img.className = 'card-image';
     img.alt = story.title_en;
     img.loading = 'lazy';
     img.decoding = 'async';
     img.width = 800;
     img.height = 500;
   
     const markLoaded = () => imgWrapper.classList.add('is-loaded');
     img.addEventListener('load', () => {
       if (typeof img.decode === 'function') {
         img.decode().then(markLoaded).catch(markLoaded);
       } else {
         markLoaded();
       }
     });
     img.addEventListener('error', markLoaded);
     img.src = story.cover;
     imgWrapper.appendChild(img);
   
     /* ---- Body ---- */
     const body = document.createElement('div');
     body.className = 'card-body';
   
     const tag = document.createElement('span');
     tag.className = 'card-tag';
     tag.textContent = story.subject;
   
     const title = document.createElement('h2');
     title.className = 'card-title';
     title.textContent = story.title_en;
   
     const subtitle = document.createElement('p');
     subtitle.className = 'card-subtitle';
     subtitle.textContent = story.title_pt;
   
     const excerpt = document.createElement('p');
     excerpt.className = 'card-excerpt';
     excerpt.textContent = story.summary;
   
     /* ---- Footer: CEFR badge · read time · arrow ---- */
     const footer = document.createElement('div');
     footer.className = 'card-footer';
   
     const meta = document.createElement('div');
     meta.className = 'card-meta';
   
     const badge = document.createElement('span');
     badge.className = 'cefr-badge';
     badge.dataset.level = cefrAttr(story.level);
     badge.textContent = story.level;
   
     const label = document.createElement('span');
     label.className = 'card-level-label';
     label.textContent = cefrLabel(story.level);
   
     const rule = document.createElement('span');
     rule.className = 'card-meta-rule';
     rule.setAttribute('aria-hidden', 'true');
   
     const readTime = document.createElement('span');
     readTime.className = 'card-read-time';
     readTime.textContent = `${story.read_minutes} min de leitura`;
   
     meta.appendChild(badge);
     meta.appendChild(label);
     meta.appendChild(rule);
     meta.appendChild(readTime);
   
     const arrow = document.createElement('span');
     arrow.className = 'card-arrow';
     arrow.setAttribute('aria-hidden', 'true');
     arrow.innerHTML = `
       <svg fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
         <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6" />
       </svg>
     `;
   
     footer.appendChild(meta);
     footer.appendChild(arrow);
   
     body.appendChild(tag);
     body.appendChild(title);
     body.appendChild(subtitle);
     body.appendChild(excerpt);
     body.appendChild(footer);
   
     card.appendChild(imgWrapper);
     card.appendChild(body);
   
     return card;
   }
   
   function renderCards() {
     cardsGridEl.innerHTML = '';
     stories.forEach((s) => cardsGridEl.appendChild(createCard(s)));
     storyCountEl.textContent = stories.length;
   }
   
   function renderLoadError() {
     if (!cardsGridEl) return;
     cardsGridEl.innerHTML = '';
     const msg = document.createElement('p');
     msg.className = 'catalog-load-error';
     msg.textContent = 'Não foi possível carregar a biblioteca. Tente recarregar a página.';
     cardsGridEl.appendChild(msg);
   }
   
   /* ==========================================================================
      FILTERING (Search Only)
      ========================================================================== */
   function applyFilters() {
     const cards = cardsGridEl.querySelectorAll('.story-card');
     const q = normalizeText(searchTerm.trim());
     let visible = 0;
   
     cards.forEach((card) => {
       // Since chips are gone, the card is always visible unless search fails
       let searchMatch = true;
       
       if (q.length > 0) {
         searchMatch =
           card.dataset.levelNorm.includes(q) ||
           card.dataset.labelNorm.includes(q) ||
           card.dataset.titleNorm.includes(q);
       }
   
       card.classList.toggle('is-filtered-out', !searchMatch);
       if (searchMatch) visible++;
     });
   
     // Empty state
     emptyStateEl?.classList.toggle('is-visible', visible === 0);
   
     // Result count
     if (filterResultCountEl) {
       filterResultCountEl.textContent =
         visible === 0 ? 'Nenhum resultado'
         : visible === 1 ? '1 história'
         : `${visible} histórias`;
     }
   
     if (storyCountEl) storyCountEl.textContent = visible;
   }
   
   /* ==========================================================================
      EVENT WIRING (Search Only)
      ========================================================================== */
   function wireFilters() {
     if (searchInputEl) {
       searchInputEl.addEventListener('input', (e) => {
         searchTerm = e.target.value;
         searchFieldEl?.classList.toggle('has-value', searchTerm.length > 0);
         applyFilters();
       });
     }
   
     if (searchClearBtn) {
       searchClearBtn.addEventListener('click', () => {
         searchTerm = '';
         if (searchInputEl) searchInputEl.value = '';
         searchFieldEl?.classList.remove('has-value');
         searchInputEl?.focus();
         applyFilters();
       });
     }
   }
